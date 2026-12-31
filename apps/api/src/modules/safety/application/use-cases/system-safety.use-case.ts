import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, GeoPoint, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { distanceMetres } from '../../domain/geo';
import { isNight } from '../../domain/night';
import {
  avoids,
  inZone,
  isLongStop,
  missedCheckIn,
  newAlert,
  openUnanswered,
  zoneHolds,
} from '../../domain/records';
import type { SafetyDependencies } from '../dependencies';
import { ACCESS_DENIED, type SafetyFailure } from '../failure';

// What safety does on its own (package 91), as the system actor: the sweep (scheduled), and the
// reads dispatch and notifications make in process.

const SYSTEM_RULE = { kind: 'system' } as const;
const isSystem = (context: CallContext): boolean => context.actor.kind === 'system';

/** Rows one sweep handles of each kind; the next run takes the rest. */
export const SWEEP_BATCH = 100;

export interface SweepOutcome {
  readonly opened: number;
  readonly missedCheckIns: number;
  readonly longStops: number;
  readonly notified: number;
  readonly purged: number;
}

/**
 * One pass, every minute: a long-stop check nobody answered opens to ops; a check-in past its
 * time and grace is missed and opens an alert; a courier on a job who stood still off its stops
 * for the settings' minutes is asked (on) or recorded (shadow); the on-call mail goes out for
 * open alerts it has not gone out for; old positions are deleted. Each step in its own unit,
 * conditional on versions, so a late or overlapping run is harmless.
 */
export class SweepSafety extends UseCase<Record<string, never>, SweepOutcome, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.sweep-safety',
    rule: SYSTEM_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SweepOutcome, SafetyFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    const settings = deps.settings.get(market.marketId);
    const now = deps.clock.now();
    const run = <T>(work: () => Promise<T>) =>
      deps.unitOfWork.run(market, async () => ok(await work()));

    const opened = await run(async () => {
      let count = 0;
      for (const alert of await deps.store.unanswered(market, now, SWEEP_BATCH)) {
        const next = openUnanswered(alert, now);
        if (next !== undefined && (await deps.store.updateAlert(market, next))) count += 1;
      }
      return count;
    });

    const missed = await run(async () => {
      let count = 0;
      const before = now.subtract({ minutes: settings.checkIn.graceMinutes });
      for (const checkIn of await deps.store.overdueCheckIns(market, before, SWEEP_BATCH)) {
        const next = missedCheckIn(checkIn, settings.checkIn.graceMinutes, now);
        if (next === undefined || !(await deps.store.updateCheckIn(market, next))) continue;
        // Check-ins turned off meanwhile: the timer ends without an alert.
        if (settings.checkIn.state !== 'on') continue;
        const position = await deps.store.findPosition(market, checkIn.courierId);
        await deps.store.insertAlert(
          market,
          newAlert({
            id: deps.ids.next<'SafetyAlert'>(),
            kind: 'missed-check-in',
            courierId: checkIn.courierId,
            deliveryId: checkIn.deliveryId,
            now,
            point:
              position === undefined
                ? null
                : {
                    ...position.point,
                    accuracyMetres: position.accuracyMetres,
                    at: position.recordedAt,
                  },
          }),
        );
        count += 1;
      }
      return count;
    });

    const longStops =
      settings.longStop.state === 'off'
        ? ok(0)
        : await run(async () => {
            let count = 0;
            const fresh = Math.max(settings.emergency.heartbeatSeconds * 3, 120);
            const since = now.subtract({ seconds: fresh });
            for (const position of await deps.store.positionsOnJob(
              market,
              since,
              SWEEP_BATCH * 5,
            )) {
              if (!isLongStop(position, settings.longStop, now, fresh)) continue;
              const shadow = settings.longStop.state === 'shadow';
              const alert = newAlert({
                id: deps.ids.next<'SafetyAlert'>(),
                kind: 'long-stop',
                courierId: position.courierId,
                deliveryId: position.deliveryId,
                now,
                point: {
                  ...position.point,
                  accuracyMetres: position.accuracyMetres,
                  at: position.recordedAt,
                },
                shadow,
                answerMinutes: settings.longStop.answerMinutes,
              });
              // A shadow alert is a record only: closed at once, nobody is asked or told.
              await deps.store.insertAlert(
                market,
                shadow
                  ? { ...alert, status: 'cancelled', lastPoint: null, resolvedAt: now }
                  : alert,
              );
              await deps.store.savePosition(market, { ...position, longStopAt: now });
              count += 1;
            }
            return count;
          });

    let notified = 0;
    if (settings.emergency.onCallEmails.length > 0) {
      const due = await deps.unitOfWork.run(
        market,
        async () => ok(await deps.store.unnotified(market, 20)),
        { readOnly: true },
      );
      for (const alert of due.ok ? due.value : []) {
        // Mail is external: outside any unit, then the mark in its own.
        try {
          await deps.notifier.notify(market, settings, alert);
        } catch {
          continue;
        }
        await run(async () => {
          const stored = await deps.store.findAlert(market, alert.id);
          if (stored !== undefined && stored.notifiedAt === null) {
            await deps.store.updateAlert(market, {
              ...stored,
              notifiedAt: deps.clock.now(),
              version: stored.version + 1,
            });
          }
        });
        notified += 1;
      }
    }

    const cutoff = now.subtract({ hours: settings.positionRetentionHours });
    const purged = await run(async () => {
      // Closed alerts keep no position past the retention either (privacy).
      await deps.store.clearClosedPoints(market, cutoff);
      return deps.store.purgePositions(market, cutoff);
    });

    const value = (result: Result<number, never>): number => (result.ok ? result.value : 0);
    return ok({
      opened: value(opened),
      missedCheckIns: value(missed),
      longStops: value(longStops),
      notified,
      purged: value(purged),
    });
  }
}

// ---------------------------------------------------------------------------------------------

export interface DispatchSafetyInput {
  readonly serviceAreaCode: string;
  /** The job's pickup and drop-off. */
  readonly points: readonly GeoPoint[];
}

export interface DispatchSafety {
  /** An unsafe zone covers the job: hold it for a dispatcher (no offers). */
  readonly held: boolean;
  /** Couriers who asked not to be sent to one of the job's stops. */
  readonly avoiders: readonly string[];
  /** last: offer them only when nobody else is left; exclude: never offer them. */
  readonly avoidMode: 'last' | 'exclude';
}

/**
 * Dispatch's read of a job's safety (in process, rule `system`). Read-only; a dispatcher's
 * manual assignment never asks it, so a person can always send a courier (owner rule 2).
 */
export class ReadDispatchSafety extends UseCase<
  DispatchSafetyInput,
  DispatchSafety,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.read-dispatch-safety',
    rule: SYSTEM_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DispatchSafetyInput,
  ): Promise<Result<DispatchSafety, SafetyFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      market,
      async () => {
        let held = false;
        if (settings.zones.enabled) {
          const zones = await this.deps.store.listZones(market, true, now, 200);
          held = zones.some(
            (zone) =>
              zoneHolds(zone, now) &&
              (zone.serviceAreaCode !== null
                ? zone.serviceAreaCode === input.serviceAreaCode
                : input.points.some((point) => inZone(zone, point))),
          );
        }
        const avoiders = new Set<string>();
        if (settings.reports.enabled) {
          for (const report of await this.deps.store.placesIn(market, input.serviceAreaCode, now)) {
            if (
              avoids(report, now) &&
              input.points.some(
                (point) =>
                  distanceMetres(point, report.point) <= settings.reports.avoidRadiusMetres,
              )
            ) {
              avoiders.add(report.courierId);
            }
          }
        }
        return ok({ held, avoiders: [...avoiders], avoidMode: settings.reports.avoidMode });
      },
      { readOnly: true },
    );
  }
}

/**
 * The outside-light reminder for a recipient's SMS about a drop-off at `at` (in process, rule
 * `system`): the settings' text at night (check-in night hours) when the reminder is on, else
 * null.
 */
export class ReadNightDropText extends UseCase<
  { readonly at: Temporal.Instant },
  string | null,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.read-night-drop-text',
    rule: SYSTEM_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly at: Temporal.Instant },
  ): Promise<Result<string | null, SafetyFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const settings = this.deps.settings.get(context.market.marketId);
    const { nightStart, nightEnd } = settings.checkIn;
    const night = isNight(input.at, settings.timeZone, nightStart, nightEnd);
    const text = settings.nightDrop.text.trim();
    return Promise.resolve(ok(settings.nightDrop.enabled && night && text !== '' ? text : null));
  }
}
