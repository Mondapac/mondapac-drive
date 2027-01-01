import type { DayPlan } from '../domain/forecast';
import { clockOf } from '../domain/forecast';
import type { OpenShiftView } from '../application/use-cases/view-forecast.use-case';
import type { CourierOpenShiftView } from '../application/use-cases/open-shifts.use-case';

/** A day of the plan: times as `HH:MM` of the Market's clock. */
export const dayBody = (day: DayPlan) => ({
  date: day.date,
  event: day.event === null ? null : { label: day.event.label, percent: day.event.percent },
  slots: day.slots.map((slot) => ({
    start: clockOf(slot.startMinute),
    expected: slot.expected,
    suggested: slot.suggested,
    booked: slot.booked,
    gap: slot.gap,
  })),
  gaps: day.gaps.map((gap) => ({
    date: gap.date,
    start: clockOf(gap.startMinute),
    minutes: gap.minutes,
    wanted: gap.wanted,
  })),
});

export const openShiftBody = (shift: OpenShiftView) => ({
  id: shift.id,
  serviceAreaCode: shift.serviceAreaCode,
  date: shift.date,
  start: clockOf(shift.startMinute),
  minutes: shift.minutes,
  wanted: shift.wanted,
  taken: shift.taken,
  status: shift.status,
});

export const courierOpenShiftBody = (shift: CourierOpenShiftView) => ({
  id: shift.id,
  serviceAreaCode: shift.serviceAreaCode,
  date: shift.date,
  start: clockOf(shift.startMinute),
  minutes: shift.minutes,
  wanted: shift.wanted,
  taken: shift.taken,
  mine: shift.mine,
  opensAt: shift.opensAt.toString(),
});
