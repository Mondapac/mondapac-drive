import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COURIER_REPORT, INCIDENT_MANAGE, MERCHANT_REPORT } from '../../contracts/permissions';
import { deliveryEvidenceFor, type Activity, type Evidence } from '../../domain/evidence';
import { incidentOpenedEvent } from '../../domain/events';
import { reportIncident, type Incident, type IncidentType } from '../../domain/incident';
import { callerOf, sourceOf, type Caller } from '../callers';
import type { IncidentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  DELIVERY_NOT_FOUND,
  refusingBrokenRules,
  type IncidentsFailure,
} from '../failure';

export interface ReportIncidentInput {
  readonly type: IncidentType;
  readonly summary: string;
  /** The delivery it is about; may be absent for an accident or a safety event. */
  readonly deliveryId?: string;
  /** The reporter's key for a retry (courier app, merchant API): the same key answers the same incident. */
  readonly idempotencyKey?: string;
}

export interface ReportedIncident {
  /** False when the idempotency key answered an incident reported earlier. */
  readonly created: boolean;
  readonly incident: Incident;
}

/**
 * Reports an incident for the caller (shared by the three entry points): the delivery's facts are
 * read through delivery (a courier only for a delivery it is or was assigned, a merchant only for
 * its own, both answered as missing otherwise), the Market's rules decide whether the type and
 * source are taken and when it is due, and one unit writes the incident, its first timeline
 * step, references to the evidence the delivery already holds, and `incidents.incident-opened`.
 */
async function report(
  deps: IncidentsDependencies,
  context: CallContext,
  caller: Caller,
  input: ReportIncidentInput,
): Promise<Result<ReportedIncident, IncidentsFailure>> {
  const { market } = context;
  const key = input.idempotencyKey ?? null;
  if (key !== null) {
    const earlier = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.incidents.findByKey(market, caller.id, key)),
      { readOnly: true },
    );
    if (earlier.ok && earlier.value !== undefined) {
      return ok({ created: false, incident: earlier.value });
    }
  }
  let delivery = null;
  if (input.deliveryId !== undefined) {
    const facts = await deps.deliveries.factsOf(context, input.deliveryId);
    if (facts === undefined) return err(DELIVERY_NOT_FOUND);
    delivery = facts;
  }
  const { rules } = deps.settings.get(market.marketId);
  const now = deps.clock.now();
  return refusingBrokenRules(async () => {
    const incident = reportIncident(
      {
        id: deps.ids.next<'Incident'>(),
        type: input.type,
        source: sourceOf(caller),
        summary: input.summary,
        delivery,
        reportedBy: caller.id,
        idempotencyKey: key,
        now,
      },
      rules,
    );
    const evidence: Evidence[] =
      delivery === null
        ? []
        : deliveryEvidenceFor(incident.type).map((kind) => ({
            id: deps.ids.next<'IncidentEvidence'>(),
            kind,
            reference: delivery.deliveryId,
            note: null,
            addedBy: caller.id,
            addedAt: now,
          }));
    const reported: Activity = {
      id: deps.ids.next<'IncidentActivity'>(),
      kind: 'reported',
      actor: caller.id,
      note: null,
      data: { type: incident.type, source: incident.source },
      occurredAt: now,
    };
    return deps.unitOfWork.run<ReportedIncident, IncidentsFailure>(market, async () => {
      if (!(await deps.incidents.insert(market, incident))) {
        // A retry raced the first report: answer the stored one.
        const stored =
          key === null ? undefined : await deps.incidents.findByKey(market, caller.id, key);
        if (stored === undefined) throw new Error('incident insert refused without a key');
        return ok({ created: false, incident: stored });
      }
      await deps.incidents.addEvidence(market, incident.id, evidence);
      await deps.incidents.addActivity(market, incident.id, [reported]);
      await deps.outbox.append(context, [incidentOpenedEvent(incident)]);
      return ok({ created: true, incident });
    });
  });
}

function reportAs(
  deps: IncidentsDependencies,
  context: CallContext,
  population: Caller['population'],
  input: ReportIncidentInput,
): Promise<Result<ReportedIncident, IncidentsFailure>> {
  const caller = callerOf(context);
  if (caller?.population !== population) return Promise.resolve(err(ACCESS_DENIED));
  return report(deps, context, caller, input);
}

/** An admin reports an incident from the panel. Rule `permissions [incidents.incident.manage]`. */
export class ReportIncident extends UseCase<
  ReportIncidentInput,
  ReportedIncident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.report-incident',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReportIncidentInput) {
    return reportAs(this.deps, context, 'admin', input);
  }
}

/**
 * A courier reports an incident from the app: about a delivery it is or was assigned, or an
 * accident or safety event on the road. Rule `permissions [incidents.courier-report.create]`.
 */
export class ReportIncidentAsCourier extends UseCase<
  ReportIncidentInput,
  ReportedIncident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.report-as-courier',
    rule: { kind: 'permissions', allOf: [COURIER_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReportIncidentInput) {
    return reportAs(this.deps, context, 'courier', input);
  }
}

/**
 * A merchant reports an incident about one of its deliveries through the API (its key's
 * merchant). Rule `permissions [incidents.merchant-report.create]`.
 */
export class ReportIncidentAsMerchant extends UseCase<
  ReportIncidentInput,
  ReportedIncident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.report-as-merchant',
    rule: { kind: 'permissions', allOf: [MERCHANT_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReportIncidentInput) {
    return reportAs(this.deps, context, 'merchant', input);
  }
}

/** The id type of an incident, for routes. */
export type IncidentId = Id<'Incident'>;
