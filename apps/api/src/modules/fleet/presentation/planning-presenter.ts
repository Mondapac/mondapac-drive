import type { CourierMessage } from '../domain/courier-message';
import type { CourierState } from '../domain/courier-state';
import type { CourierPerformance } from '../domain/performance';
import { formatClock } from '../domain/shift-plan';
import type {
  OwnShiftPlanView,
  PlannedShiftView,
  ShiftPlanWeekView,
} from '../application/use-cases/shift-plans.use-case';

// The wire shapes of contracts/http.ts: ids as strings, instants ISO UTC, dates `YYYY-MM-DD`,
// clock times `HH:MM` in the Market's zone. Nothing but ids, times, areas and counts.

export const plannedShiftBody = (shift: PlannedShiftView) => ({
  id: shift.id,
  courierId: shift.courierId,
  accountId: shift.accountId,
  date: shift.date,
  start: formatClock(shift.startMinute),
  minutes: shift.minutes,
  serviceAreaCode: shift.serviceAreaCode,
  vehicleId: shift.vehicleId,
});

const rosterCourierBody = (courier: CourierState) => ({
  courierId: courier.id,
  accountId: courier.actorId,
  serviceAreaCode: courier.serviceAreaCode,
  vehicles: courier.vehicles
    .filter((vehicle) => vehicle.active)
    .map((vehicle) => ({
      id: vehicle.id,
      type: vehicle.type,
      plate: vehicle.plate ?? null,
      coldBox: vehicle.coldBox,
    })),
});

export const shiftPlanWeekBody = (view: ShiftPlanWeekView) => ({
  week: view.week,
  timeZone: view.timeZone,
  days: view.days,
  publishedAt: view.publishedAt,
  changedSincePublish: view.changedSincePublish,
  past: view.past,
  shifts: view.shifts.map(plannedShiftBody),
  couriers: view.couriers.map(rosterCourierBody),
  coverage: view.coverage,
});

export const ownShiftPlanBody = (view: OwnShiftPlanView) => view;

export const performanceBody = (performance: CourierPerformance) => ({
  days: performance.days,
  from: performance.from.toString(),
  to: performance.to.toString(),
  offers: performance.offers,
  acceptanceRate: performance.acceptanceRate,
  deliveries: {
    delivered: performance.delivered,
    failed: performance.failed,
    withPromise: performance.withPromise,
    onTime: performance.onTime,
  },
  onTimeRate: performance.onTimeRate,
  avgPickupSeconds: performance.avgPickupSeconds,
  avgDropSeconds: performance.avgDropSeconds,
});

export const messageListBody = (messages: readonly CourierMessage[]) => ({
  items: messages.map((message) => ({
    id: message.id,
    text: message.text,
    sentAt: message.sentAt.toString(),
  })),
});
