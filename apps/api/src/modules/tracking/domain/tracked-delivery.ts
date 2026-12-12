import { err, ok } from '@mondapac-drive/shared-kernel';
import type { GeoPoint, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import type { VehicleType } from './vehicle';

/**
 * The delivery statuses as the delivery module names them. Tracking keeps its own copy of the
 * vocabulary (a module never imports another's domain) and learns each change through
 * {@link TrackDelivery}, called by delivery and dispatch.
 */
export const TRACKED_STATUSES = [
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'AT_DROPOFF',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
] as const;
export type TrackedStatus = (typeof TRACKED_STATUSES)[number];

/**
 * What a customer may know of a delivery. `ended` covers every final or failed status: from
 * then on the tracking link shows nothing at all.
 */
export type TrackingPhase =
  'awaiting_courier' | 'heading_to_pickup' | 'on_the_way' | 'arriving' | 'ended';

const PHASES: Readonly<Record<TrackedStatus, TrackingPhase>> = Object.freeze({
  SCHEDULED: 'awaiting_courier',
  DISPATCHING: 'awaiting_courier',
  ASSIGNED: 'heading_to_pickup',
  AT_PICKUP: 'heading_to_pickup',
  PICKED_UP: 'on_the_way',
  AT_DROPOFF: 'arriving',
  DELIVERED: 'ended',
  DELIVERY_FAILED: 'ended',
  RETURNING: 'ended',
  RETURNED: 'ended',
  CANCELLED: 'ended',
});

export function phaseOf(status: TrackedStatus): TrackingPhase {
  return PHASES[status];
}

/** The courier's position is shown to the customer from pickup until drop-off only. */
export function showsCourierToCustomer(phase: TrackingPhase): boolean {
  return phase === 'on_the_way' || phase === 'arriving';
}

/** Tracking's view of one delivery: who carries it, where it goes, and how far it has got. */
export interface TrackedDelivery {
  readonly deliveryId: Id<'Delivery'>;
  readonly status: TrackedStatus;
  readonly courierId?: string;
  readonly vehicle?: VehicleType;
  readonly pickup: GeoPoint;
  readonly dropoff: GeoPoint;
  readonly startedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  /** Set once the delivery reaches an `ended` phase; it never changes after that. */
  readonly endedAt?: Temporal.Instant;
  readonly version: number;
  /**
   * The last delivery aggregate version a lifecycle event applied (see
   * {@link followDelivery}); absent while only direct reports changed it.
   */
  readonly deliveryVersion?: number;
  /**
   * The merchant's order reference, read from delivery when tracking first hears of it, so the
   * recipient's page can name the order (package 54). The recipient already has it by SMS.
   */
  readonly reference?: string;
  /**
   * The assigned courier's first name, read from identity when a lifecycle event names the
   * courier (package 54). Personal data: kept only while the delivery runs and dropped when it
   * ends or the courier changes.
   */
  readonly courierFirstName?: string;
}

/** A change reported by delivery or dispatch. */
export interface TrackingUpdate {
  readonly status: TrackedStatus;
  /** The assigned courier; absent when nobody carries the delivery (yet, or any more). */
  readonly courierId?: string;
  readonly vehicle?: VehicleType;
}

export type TrackingRefusal = { readonly code: 'tracking.ended' };

export function startTracking(
  input: {
    readonly deliveryId: Id<'Delivery'>;
    readonly pickup: GeoPoint;
    readonly dropoff: GeoPoint;
  } & TrackingUpdate,
  now: Temporal.Instant,
): TrackedDelivery {
  const ended = phaseOf(input.status) === 'ended';
  return {
    deliveryId: input.deliveryId,
    status: input.status,
    ...courierOf(input),
    pickup: input.pickup,
    dropoff: input.dropoff,
    startedAt: now,
    updatedAt: now,
    ...(ended ? { endedAt: now } : {}),
    version: 1,
  };
}

/**
 * Applies a reported change. An ended delivery refuses every further change, so its trail and
 * link stay closed. A report that changes nothing answers the same state (a redelivered event).
 */
export function updateTracking(
  state: TrackedDelivery,
  update: TrackingUpdate,
  now: Temporal.Instant,
): Result<TrackedDelivery, TrackingRefusal> {
  if (state.endedAt !== undefined) return err({ code: 'tracking.ended' });
  if (
    state.status === update.status &&
    state.courierId === update.courierId &&
    state.vehicle === update.vehicle
  ) {
    return ok(state);
  }
  const ended = phaseOf(update.status) === 'ended';
  return ok({
    deliveryId: state.deliveryId,
    status: update.status,
    ...courierOf(update),
    pickup: state.pickup,
    dropoff: state.dropoff,
    startedAt: state.startedAt,
    updatedAt: now,
    ...(ended ? { endedAt: now } : {}),
    version: state.version + 1,
    ...(state.deliveryVersion === undefined ? {} : { deliveryVersion: state.deliveryVersion }),
    ...(state.reference === undefined ? {} : { reference: state.reference }),
    // The name is the courier's: kept only while the same courier carries a running delivery.
    ...(state.courierFirstName === undefined || ended || update.courierId !== state.courierId
      ? {}
      : { courierFirstName: state.courierFirstName }),
  });
}

/**
 * One delivery lifecycle event as tracking reads it (delivery.booked, delivery.status-changed,
 * delivery.cancelled). `courierId` is absent when the event says nothing of the courier (booked,
 * cancelled), and null when it says nobody carries the delivery.
 */
export interface LifecycleReport {
  readonly deliveryVersion: number;
  readonly status: TrackedStatus;
  readonly courierId?: string | null;
  /** The first name of the courier the report names, when identity gave one. */
  readonly courierFirstName?: string;
}

/** Where a delivery goes, read from delivery when tracking first hears of it. */
export interface DeliveryRoute {
  readonly pickup: GeoPoint;
  readonly dropoff: GeoPoint;
  readonly vehicle?: VehicleType;
  /** The merchant's order reference, when delivery gave one. */
  readonly reference?: string;
}

/**
 * What a lifecycle event does to tracking's view. Events arrive at least once and in any order,
 * so an event at or below the version already applied changes nothing, nor does any event after
 * the delivery ended. The first event starts tracking from the delivery's route; later events
 * keep the vehicle and, unless they name one, the courier. Answers the state unchanged when
 * nothing changes (the caller then saves nothing).
 */
export function followDelivery(
  state: TrackedDelivery | undefined,
  deliveryId: Id<'Delivery'>,
  report: LifecycleReport,
  route: DeliveryRoute | undefined,
  now: Temporal.Instant,
): Result<TrackedDelivery, { readonly code: 'tracking.route-unknown' }> {
  if (state === undefined) {
    if (route === undefined) return err({ code: 'tracking.route-unknown' });
    const courierId = report.courierId ?? undefined;
    const started = startTracking(
      {
        deliveryId,
        status: report.status,
        ...(courierId === undefined ? {} : { courierId }),
        ...(route.vehicle === undefined ? {} : { vehicle: route.vehicle }),
        pickup: route.pickup,
        dropoff: route.dropoff,
      },
      now,
    );
    return ok(
      withNames(
        { ...started, deliveryVersion: report.deliveryVersion },
        route.reference,
        undefined,
        report,
      ),
    );
  }
  // A re-attempt after a failed one (package 64) sends the courier back to the door: tracking,
  // ended at the failure, runs again for the newer report.
  const reopens =
    state.endedAt !== undefined &&
    state.status === 'DELIVERY_FAILED' &&
    report.status === 'PICKED_UP' &&
    (state.deliveryVersion === undefined || report.deliveryVersion > state.deliveryVersion);
  if (state.endedAt !== undefined && !reopens) return ok(state);
  const current = reopens ? withoutEnd(state) : state;
  if (current.deliveryVersion !== undefined && report.deliveryVersion <= current.deliveryVersion) {
    return ok(state);
  }
  const courierId =
    report.courierId === undefined ? current.courierId : (report.courierId ?? undefined);
  const updated = updateTracking(
    current,
    {
      status: report.status,
      ...(courierId === undefined ? {} : { courierId }),
      ...(current.vehicle === undefined ? {} : { vehicle: current.vehicle }),
    },
    now,
  );
  // The state has not ended (checked above), so the update is always admitted.
  const next = updated.ok ? updated.value : current;
  // An event that changes neither status nor courier still records its version.
  const versioned =
    next === current
      ? {
          ...current,
          updatedAt: now,
          version: current.version + 1,
          deliveryVersion: report.deliveryVersion,
        }
      : { ...next, deliveryVersion: report.deliveryVersion };
  return ok(withNames(versioned, current.reference, current, report));
}

/**
 * Sets the reference and the courier's first name on the next state: the name stays while the
 * same courier carries the delivery, a report that names a courier gives the name, and an ended
 * delivery or a change of courier drops it.
 */
function withNames(
  next: TrackedDelivery,
  reference: string | undefined,
  previous: TrackedDelivery | undefined,
  report: LifecycleReport,
): TrackedDelivery {
  const { reference: oldReference, courierFirstName: oldName, ...rest } = next;
  void oldReference;
  void oldName;
  const sameCourier =
    previous !== undefined &&
    previous.courierId !== undefined &&
    previous.courierId === next.courierId;
  const named = typeof report.courierId === 'string' && report.courierId === next.courierId;
  const courierFirstName =
    next.endedAt !== undefined || next.courierId === undefined
      ? undefined
      : named && report.courierFirstName !== undefined
        ? report.courierFirstName
        : sameCourier
          ? previous.courierFirstName
          : undefined;
  return {
    ...rest,
    ...(reference === undefined ? {} : { reference }),
    ...(courierFirstName === undefined ? {} : { courierFirstName }),
  };
}

/** The state with its end taken back, for a re-attempt after a failed delivery. */
function withoutEnd(state: TrackedDelivery): TrackedDelivery {
  const { endedAt: ended, ...rest } = state;
  void ended;
  return rest;
}

/** Whether a ping of the delivery's courier adds to its breadcrumb trail. */
export function recordsTrail(delivery: TrackedDelivery, courierId: string): boolean {
  const phase = phaseOf(delivery.status);
  return (
    delivery.endedAt === undefined &&
    delivery.courierId === courierId &&
    phase !== 'awaiting_courier' &&
    phase !== 'ended'
  );
}

function courierOf(update: TrackingUpdate): Pick<TrackedDelivery, 'courierId' | 'vehicle'> {
  return {
    ...(update.courierId === undefined ? {} : { courierId: update.courierId }),
    ...(update.vehicle === undefined ? {} : { vehicle: update.vehicle }),
  };
}
