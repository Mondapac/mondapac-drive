import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { GeoPoint, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ACCESS_DENIED, isSystem } from '../callers';
import type { TrackingFailure } from '../failure';
import type { TrackingRepository } from '../ports';

/** How far from the asked instant a breadcrumb may be. */
export const POSITION_WINDOW_SECONDS = 120;
const MAX_CRUMBS = 500;

export interface PositionAtTimeInput {
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: string;
  readonly at: Temporal.Instant;
}

export interface PastPosition {
  readonly point: GeoPoint;
  readonly accuracyMetres: number;
}

export interface PositionAtTimeDependencies {
  readonly tracking: TrackingRepository;
  readonly unitOfWork: UnitOfWork;
}

/**
 * Where the courier was on a delivery at an instant: their breadcrumb nearest to it within
 * {@link POSITION_WINDOW_SECONDS}, or null. For `places`' learned pins. Rule `system`.
 */
export class PositionAtTime extends UseCase<
  PositionAtTimeInput,
  PastPosition | null,
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.position-at-time',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PositionAtTimeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PositionAtTimeInput,
  ): Promise<Result<PastPosition | null, TrackingFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const window = { seconds: POSITION_WINDOW_SECONDS };
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.deps.tracking.breadcrumbsBetween(
            market,
            input.deliveryId,
            input.at.subtract(window),
            input.at.add(window),
            MAX_CRUMBS,
          ),
        ),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const away = (instant: Temporal.Instant) =>
      Math.abs(instant.epochMilliseconds - input.at.epochMilliseconds);
    const nearest = read.value
      .filter((crumb) => crumb.courierId === input.courierId)
      .sort((a, b) => away(a.recordedAt) - away(b.recordedAt))[0];
    return ok(
      nearest === undefined
        ? null
        : { point: nearest.point, accuracyMetres: nearest.accuracyMetres },
    );
  }
}
