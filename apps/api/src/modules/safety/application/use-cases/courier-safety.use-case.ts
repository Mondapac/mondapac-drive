import { err, ok, parsePlainText } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SAFETY_COURIER } from '../../contracts/permissions';
import { emergencyRaisedAudit } from '../../domain/audit-actions';
import { isPoint } from '../../domain/geo';
import {
  answeredOk,
  checkedIn,
  endedCheckIn,
  markedSafe,
  newAlert,
  newCheckIn,
  nextPosition,
  REPORT_KINDS,
  withdrawnAvoid,
  withPoint,
  type Alert,
  type CheckIn,
  type ReportKind,
  type SafetyReport,
  type SharedPoint,
  type StopKind,
} from '../../domain/records';
import type { SafetyDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  ALERT_NOT_FOUND,
  CHECK_IN_NOT_FOUND,
  CONFLICT,
  courierOf,
  DELIVERY_NOT_FOUND,
  FEATURE_OFF,
  INVALID,
  REPORT_NOT_FOUND,
  refusingBrokenRules,
  type SafetyFailure,
} from '../failure';
import type { CourierDelivery, EmergencyContactRecord } from '../ports';
import { checkInReasonFor, courierStatus, ON_JOB, type CourierStatus } from '../status';

// The courier app's safety tools (package 91). The courier is always the session's account;
// a delivery they name is read from delivery as their own (another courier's answers as none).
// Positions are kept only while the courier is on a job or has an open alert, one row a
// courier, and deleted after the settings' retention.

const COURIER_RULE = { kind: 'permissions', allOf: [SAFETY_COURIER.key] } as const;

export interface PointInput {
  readonly lat?: number;
  readonly lng?: number;
  readonly accuracyMetres?: number;
}

function sharedPoint(
  input: PointInput,
  at: SharedPoint['at'],
): Result<SharedPoint | null, SafetyFailure> {
  if (input.lat === undefined && input.lng === undefined) return ok(null);
  const point = { lat: input.lat, lng: input.lng };
  if (!isPoint(point)) return err(INVALID('lat and lng must be a valid position'));
  const accuracy = input.accuracyMetres;
  if (
    accuracy !== undefined &&
    !(Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 100_000)
  ) {
    return err(INVALID('accuracyMetres must be 0 to 100000'));
  }
  return ok({ lat: point.lat, lng: point.lng, accuracyMetres: accuracy ?? null, at });
}

/** The courier's own delivery on the job, or undefined (none named, not theirs, or ended). */
async function ownDeliveryOnJob(
  deps: SafetyDependencies,
  context: CallContext,
  deliveryId: string | null | undefined,
): Promise<CourierDelivery | undefined> {
  if (deliveryId === undefined || deliveryId === null || deliveryId === '') return undefined;
  const delivery = await deps.deliveries.ownDelivery(context, deliveryId);
  return delivery !== undefined && ON_JOB.has(delivery.status) ? delivery : undefined;
}

// ---------------------------------------------------------------------------------------------

export interface StatusInput {
  readonly deliveryId?: string | null;
}

/** What the app shows. Rule `permissions [safety.courier.use]`, couriers only. */
export class ViewCourierSafety extends UseCase<StatusInput, CourierStatus, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.view-courier-safety',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StatusInput,
  ): Promise<Result<CourierStatus, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const delivery = await ownDeliveryOnJob(this.deps, context, input.deliveryId);
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      context.market,
      async () =>
        ok(await courierStatus(this.deps, context, courierId, { delivery, point: null, now })),
      { readOnly: true },
    );
  }
}

export interface HeartbeatInput extends PointInput {
  readonly deliveryId?: string | null;
}

/**
 * The app's position while on a job or in an emergency: kept as the courier's one latest
 * position (long-stop watch) and on their active alerts; answers the status. Outside a job and
 * without an open alert nothing is stored. Rule `permissions [safety.courier.use]`.
 */
export class SendSafetyHeartbeat extends UseCase<HeartbeatInput, CourierStatus, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.send-safety-heartbeat',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: HeartbeatInput,
  ): Promise<Result<CourierStatus, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const now = this.deps.clock.now();
    const point = sharedPoint(input, now);
    if (!point.ok) return point;
    if (point.value === null) return err(INVALID('lat and lng are required'));
    const shared = point.value;
    const delivery = await ownDeliveryOnJob(this.deps, context, input.deliveryId);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    return this.deps.unitOfWork.run(market, async () => {
      const alerts = await this.deps.store.activeAlertsOf(market, courierId);
      for (const alert of alerts) {
        await this.deps.store.updateAlert(market, withPoint(alert, shared));
      }
      if (delivery !== undefined || alerts.length > 0) {
        const previous = await this.deps.store.findPosition(market, courierId);
        await this.deps.store.savePosition(
          market,
          nextPosition(
            previous,
            {
              courierId,
              deliveryId: delivery === undefined ? null : (input.deliveryId ?? null),
              point: { lat: shared.lat, lng: shared.lng },
              accuracyMetres: shared.accuracyMetres,
              now,
              stops: delivery === undefined ? [] : [delivery.pickup.point, delivery.dropoff.point],
            },
            settings.longStop.stillRadiusMetres,
          ),
        );
      }
      return ok(
        await courierStatus(this.deps, context, courierId, { delivery, point: shared, now }),
      );
    });
  }
}

export interface EmergencyInput extends PointInput {
  readonly deliveryId?: string | null;
}

/**
 * The emergency button: opens an emergency alert for ops with the position, or answers the
 * open one (with the newer position). Never refused for a setting: the button may be hidden,
 * but a press is always recorded. Audited, the courier as actor. The on-call mail goes out
 * right after, and again from the sweep if that fails.
 */
export class RaiseEmergency extends UseCase<EmergencyInput, Alert, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.raise-emergency',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: EmergencyInput,
  ): Promise<Result<Alert, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const now = this.deps.clock.now();
    const point = sharedPoint(input, now);
    if (!point.ok) return point;
    const delivery = await ownDeliveryOnJob(this.deps, context, input.deliveryId);
    const { market } = context;
    const saved = await this.deps.unitOfWork.run(market, async () => {
      const open = (await this.deps.store.activeAlertsOf(market, courierId)).find(
        (alert) => alert.kind === 'emergency' && !alert.shadow,
      );
      if (open !== undefined) {
        const next = point.value === null ? open : withPoint(open, point.value);
        if (next !== open && !(await this.deps.store.updateAlert(market, next)))
          return err(CONFLICT);
        return ok({ alert: next, created: false });
      }
      const alert = newAlert({
        id: this.deps.ids.next<'SafetyAlert'>(),
        kind: 'emergency',
        courierId,
        deliveryId: delivery === undefined ? null : (input.deliveryId ?? null),
        now,
        point: point.value,
      });
      await this.deps.store.insertAlert(market, alert);
      await this.deps.audit.record(
        context,
        emergencyRaisedAudit.entry(alert.id as Id, {
          after: { courierId: courierId as Id, withPosition: point.value !== null },
        }),
      );
      return ok({ alert, created: true });
    });
    if (!saved.ok) return saved;
    if (saved.value.created) await notifyNow(this.deps, context, saved.value.alert);
    return ok(saved.value.alert);
  }
}

/** Sends the on-call mail now; a failure is left to the sweep, which retries. */
async function notifyNow(
  deps: SafetyDependencies,
  context: CallContext,
  alert: Alert,
): Promise<void> {
  const { market } = context;
  const settings = deps.settings.get(market.marketId);
  if (settings.emergency.onCallEmails.length === 0) return;
  try {
    await deps.notifier.notify(market, settings, alert);
  } catch {
    return;
  }
  await deps.unitOfWork.run(market, async () => {
    const stored = await deps.store.findAlert(market, alert.id);
    if (stored !== undefined && stored.notifiedAt === null) {
      await deps.store.updateAlert(market, {
        ...stored,
        notifiedAt: deps.clock.now(),
        version: stored.version + 1,
      });
    }
    return ok(undefined);
  });
}

export interface AlertRef {
  readonly alertId: string;
}

/** "I'm safe now" on the courier's emergency: noted for ops, who close it. */
export class MarkCourierSafe extends UseCase<AlertRef, Alert, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.mark-courier-safe',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AlertRef): Promise<Result<Alert, SafetyFailure>> {
    return changeOwnAlert(this.deps, context, input.alertId, 'emergency', markedSafe);
  }
}

/** "I'm OK" to a long-stop check: the check is cancelled before ops are alerted. */
export class AnswerSafetyCheck extends UseCase<AlertRef, Alert, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.answer-safety-check',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AlertRef): Promise<Result<Alert, SafetyFailure>> {
    return changeOwnAlert(this.deps, context, input.alertId, 'long-stop', answeredOk);
  }
}

function changeOwnAlert(
  deps: SafetyDependencies,
  context: CallContext,
  alertId: string,
  kind: Alert['kind'],
  change: (alert: Alert, now: ReturnType<SafetyDependencies['clock']['now']>) => Alert,
): Promise<Result<Alert, SafetyFailure>> {
  const courierId = courierOf(context);
  if (courierId === null) return Promise.resolve(err(ACCESS_DENIED));
  const { market } = context;
  return refusingBrokenRules(() =>
    deps.unitOfWork.run(market, async () => {
      const alert = await deps.store.findAlert(market, alertId);
      if (alert === undefined || alert.courierId !== courierId || alert.kind !== kind) {
        return err(ALERT_NOT_FOUND);
      }
      const next = change(alert, deps.clock.now());
      if (next !== alert && !(await deps.store.updateAlert(market, next))) return err(CONFLICT);
      return ok(next);
    }),
  );
}

// ---------------------------------------------------------------------------------------------

export interface ContactInput {
  readonly name: string;
  readonly phone: string;
  readonly relation?: string | null;
}

const PHONE = /^\+?[0-9][0-9 ()-]{4,22}[0-9]$/u;

function cleanText(value: string, max: number, field: string): Result<string, SafetyFailure> {
  const text = value.trim();
  const plain = parsePlainText(text);
  if (text.length === 0 || text.length > max || !plain.ok) {
    return err(INVALID(`${field} must be 1 to ${max} characters of plain text`));
  }
  return ok(text);
}

/** The courier's emergency contact (shown to ops on an alert only). */
export class SetEmergencyContact extends UseCase<
  ContactInput,
  EmergencyContactRecord,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.set-emergency-contact',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ContactInput,
  ): Promise<Result<EmergencyContactRecord, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const name = cleanText(input.name, 100, 'name');
    if (!name.ok) return name;
    const phone = input.phone.trim();
    if (!PHONE.test(phone)) return err(INVALID('phone must be a phone number'));
    let relation: string | null = null;
    if (input.relation !== undefined && input.relation !== null && input.relation.trim() !== '') {
      const cleaned = cleanText(input.relation, 40, 'relation');
      if (!cleaned.ok) return cleaned;
      relation = cleaned.value;
    }
    const contact: EmergencyContactRecord = {
      courierId,
      name: name.value,
      phone,
      relation,
      updatedAt: this.deps.clock.now(),
    };
    return this.deps.unitOfWork.run(context.market, async () => {
      await this.deps.store.saveContact(context.market, contact);
      return ok(contact);
    });
  }
}

/** Removes the courier's emergency contact. */
export class RemoveEmergencyContact extends UseCase<
  Record<string, never>,
  { readonly removed: boolean },
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.remove-emergency-contact',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly removed: boolean }, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return Promise.resolve(err(ACCESS_DENIED));
    return this.deps.unitOfWork.run(context.market, async () =>
      ok({ removed: await this.deps.store.deleteContact(context.market, courierId) }),
    );
  }
}

// ---------------------------------------------------------------------------------------------

export interface StartCheckInInput {
  readonly deliveryId?: string | null;
}

/**
 * Starts the check-in timer of a delivery that needs one (night, or a flagged place); the
 * active one is answered again. Rule `permissions [safety.courier.use]`.
 */
export class StartCheckIn extends UseCase<StartCheckInInput, CheckIn, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.start-check-in',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StartCheckInInput,
  ): Promise<Result<CheckIn, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (settings.checkIn.state !== 'on') return err(FEATURE_OFF);
    const delivery = await ownDeliveryOnJob(this.deps, context, input.deliveryId);
    if (delivery === undefined) return err(DELIVERY_NOT_FOUND);
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(market, async () => {
      const active = await this.deps.store.activeCheckInOf(market, courierId);
      if (active !== undefined) return ok(active);
      const reason = await checkInReasonFor(this.deps, context, settings, delivery, now);
      if (reason === null) {
        return err({ code: 'safety.check-in-not-required', message: 'No check-in is needed now' });
      }
      const checkIn = newCheckIn({
        id: this.deps.ids.next<'SafetyCheckIn'>(),
        courierId,
        deliveryId: input.deliveryId ?? null,
        reason,
        intervalMinutes: settings.checkIn.intervalMinutes,
        now,
      });
      await this.deps.store.insertCheckIn(market, checkIn);
      return ok(checkIn);
    });
  }
}

export interface CheckInRef {
  readonly checkInId: string;
}

function changeOwnCheckIn(
  deps: SafetyDependencies,
  context: CallContext,
  checkInId: string,
  change: (checkIn: CheckIn, now: ReturnType<SafetyDependencies['clock']['now']>) => CheckIn,
): Promise<Result<CheckIn, SafetyFailure>> {
  const courierId = courierOf(context);
  if (courierId === null) return Promise.resolve(err(ACCESS_DENIED));
  const { market } = context;
  return refusingBrokenRules(() =>
    deps.unitOfWork.run(market, async () => {
      const checkIn = await deps.store.findCheckIn(market, checkInId);
      if (checkIn === undefined || checkIn.courierId !== courierId) return err(CHECK_IN_NOT_FOUND);
      const next = change(checkIn, deps.clock.now());
      if (next !== checkIn && !(await deps.store.updateCheckIn(market, next))) return err(CONFLICT);
      return ok(next);
    }),
  );
}

/** "I'm OK": the timer starts again. */
export class ConfirmCheckIn extends UseCase<CheckInRef, CheckIn, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.confirm-check-in',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CheckInRef,
  ): Promise<Result<CheckIn, SafetyFailure>> {
    return changeOwnCheckIn(this.deps, context, input.checkInId, checkedIn);
  }
}

/** Ends the timer (the delivery is done, or the courier left the job). */
export class EndCheckIn extends UseCase<CheckInRef, CheckIn, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.end-check-in',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CheckInRef,
  ): Promise<Result<CheckIn, SafetyFailure>> {
    return changeOwnCheckIn(this.deps, context, input.checkInId, endedCheckIn);
  }
}

// ---------------------------------------------------------------------------------------------

export interface ReportInput {
  readonly deliveryId: string;
  readonly stop: StopKind;
  readonly kind: string;
  readonly note?: string | null;
  readonly avoid: boolean;
}

/**
 * A safety issue at a stop of the courier's own delivery (while on it or after it, as long as
 * delivery still names them), with "don't send me there again" if they ask: dispatch then
 * offers them jobs there last (or never; setting), which never counts against their ranking or
 * pay. Goes to the ops review queue.
 */
export class ReportSafetyIssue extends UseCase<ReportInput, SafetyReport, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.report-safety-issue',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReportInput,
  ): Promise<Result<SafetyReport, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (!settings.reports.enabled) return err(FEATURE_OFF);
    if (!(REPORT_KINDS as readonly string[]).includes(input.kind)) {
      return err(INVALID('kind is not a report kind'));
    }
    if (input.stop !== 'pickup' && input.stop !== 'dropoff') return err(INVALID('stop'));
    let note: string | null = null;
    if (input.note !== undefined && input.note !== null && input.note.trim() !== '') {
      const cleaned = cleanText(input.note, 500, 'note');
      if (!cleaned.ok) return cleaned;
      note = cleaned.value;
    }
    const delivery =
      input.deliveryId === ''
        ? undefined
        : await this.deps.deliveries.ownDelivery(context, input.deliveryId);
    if (delivery === undefined) return err(DELIVERY_NOT_FOUND);
    const stop = delivery[input.stop];
    const now = this.deps.clock.now();
    const report: SafetyReport = {
      id: this.deps.ids.next<'SafetyReport'>(),
      courierId,
      deliveryId: input.deliveryId,
      kind: input.kind as ReportKind,
      stop: input.stop,
      note,
      address: stop.address,
      place: [stop.suburb, stop.postcode].filter((part) => part !== null && part !== '').join(' '),
      serviceAreaCode: delivery.serviceAreaCode,
      point: stop.point,
      avoidUntil: input.avoid ? now.add({ hours: settings.reports.avoidDays * 24 }) : null,
      status: 'new',
      flaggedUntil: null,
      createdAt: now,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      version: 1,
    };
    return this.deps.unitOfWork.run(market, async () => {
      await this.deps.store.insertReport(market, report);
      return ok(report);
    });
  }
}

/** The courier's places they asked not to be sent to, newest first. */
export class ListCourierAvoids extends UseCase<
  Record<string, never>,
  readonly SafetyReport[],
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.list-courier-avoids',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<readonly SafetyReport[], SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return Promise.resolve(err(ACCESS_DENIED));
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      context.market,
      async () => ok(await this.deps.store.avoidsOf(context.market, courierId, now)),
      { readOnly: true },
    );
  }
}

export interface ReportRef {
  readonly reportId: string;
}

/** The courier takes back their "don't send me there" (the report stays for ops). */
export class RemoveCourierAvoid extends UseCase<ReportRef, SafetyReport, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.remove-courier-avoid',
    rule: COURIER_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ReportRef,
  ): Promise<Result<SafetyReport, SafetyFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(market, async () => {
      const report = await this.deps.store.findReport(market, input.reportId);
      if (report === undefined || report.courierId !== courierId) return err(REPORT_NOT_FOUND);
      const next = withdrawnAvoid(report);
      if (next !== report && !(await this.deps.store.updateReport(market, next)))
        return err(CONFLICT);
      return ok(next);
    });
  }
}

export type { CourierStatus } from '../status';
export type { EmergencyContactRecord } from '../ports';
