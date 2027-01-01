# Demand forecast and shift suggestions (handoff 100)

Module `apps/api/src/modules/forecasting`; panel `/forecast`, Settings > Demand forecast.

## What it does

- **Counts bookings** per service area and local quarter hour from delivery's events
  (`DeliveryBooked`, `DeliveryCancelled`; each handled once through `forecasting.inbox`). A
  scheduled delivery counts at its window start, an on-demand one when it was booked. No
  recipient data is kept. Counting runs whatever the setting, so history builds while off.
- **Forecasts** each slot of the next `horizonDays` days: the same weekday and time over the last
  `historyWeeks` weeks, each older week weighted by `recencyPercent` (`seasonal`). With fewer than
  `minHistoryWeeks` weeks it uses a plain average of recent days (`baseline`), with none it says
  so (`none`). A promotion or holiday in `events` scales its whole day by `percent`.
- **Suggests couriers** per slot: `ceil(expected per hour / deliveriesPerCourierHour × (1 +
  bufferPercent))`, at least `minCouriers` when anything is expected. **Booked** couriers are the
  fleet's planned shifts (published shift plans) plus open shifts taken.
- **Gaps** are cut in layers: a long thin shortfall and a short peak on top become a long shift
  and a short one. Runs are cut at 12 hours and stretched to `openShifts.minMinutes` within the
  day. Today's gaps start from now on.
- **Open shifts** (state `on` only): a dispatcher opens a gap for gig (contractor) couriers in one
  click; couriers list, take and let go of them in the courier API
  (`forecasting/courier/open-shifts`). Taking closes `claimCutoffMinutes` before the start, at
  most `maxPerCourierPerDay` a day. Letting one go before it starts, or an admin cancelling one,
  never penalises anyone (Fair Work rule).
- **Accuracy**: an hourly job keeps tomorrow's forecast (`forecasting.snapshots`); the page and
  the Reports page show MAPE, WAPE and bias over the last `accuracyDays` days.
- **Package 98** reads `DemandForecastReader` (exported) for its demand map; it answers slots only
  while the state is `on`.

## Settings (`forecasting`, dispatch category, one dispatcher, audited)

`state` off / shadow / on (AU starts in shadow), `horizonDays`, `slotMinutes`, `historyWeeks`,
`minHistoryWeeks`, `recencyPercent`, `deliveriesPerCourierHour`, `bufferPercent`, `minCouriers`,
`accuracyDays`, `events[]`, `openShifts.{minMinutes,maxPerCourierPerDay,claimCutoffMinutes}`.
Defaults in `config/markets/<CODE>.json`.

## Keys

`forecasting.forecast.view` (operator, dispatcher), `forecasting.open-shift.manage` (dispatcher),
`forecasting.open-shift.claim` (courier scope).

## Not built here

The courier app screen for open shifts (API is ready); outbox events from forecasting.
