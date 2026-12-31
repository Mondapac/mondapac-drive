# Delay watch and rescue (package 96)

The delay watch predicts, for every open delivery, when it reaches the drop-off and compares it
with when it is due. It marks each delivery **on track**, **at risk** or **late**, shows at-risk
and late deliveries on the dispatch board, may tell the recipient and the merchant, and helps a
dispatcher move a delivery to a courier who gets it there sooner (**rescue**).

Everything is a panel setting: section `eta-watch` (`dispatch.etaWatch` in the Market file), one
dispatcher with the dispatch key, audited. The recipient's text is in `recipient-texts`
(`notifications.sms.templates.delayed`, placeholder `{newTime}`).

## How a check works

- Job `dispatch.watch-etas` ticks every 30 s; the check runs only when `intervalSeconds` passed
  since the Market's last check, and only while `state` is `on`.
- Watched: jobs OFFERING or EXHAUSTED (no courier: assumed `unassignedAssumeMinutes` to find
  one), ASSIGNED (courier to pickup, a stop's minutes, then the trip) and COLLECTED in the last
  24 h whose delivery is PICKED_UP or AT_DROPOFF (courier to drop-off). At most `maxDeliveries`,
  chilled and frozen first.
- Due: a scheduled delivery's window end; on-demand: booking + `dispatch.onDemandTargetMinutes`.
- Travel times: `etaSource` `osrm` (self-hosted) with the straight line as fallback, or
  `straight`. Never Google: the watch costs nothing per check.
- Late: predicted past due by more than `lateGraceMinutes` (or, with no live position, the due
  time passed). At risk: spare time under the larger of `atRiskMinutes` (`coldAtRiskMinutes`
  for chilled/frozen) and `atRiskPercent` of the time left.
- Records live in `dispatch.eta_watches` (ids, times, minutes; no position or address). A full
  check closes records of deliveries it no longer saw.

## Who is told

- Dispatchers: the "Delays" strip on `/dispatch` (`GET dispatch/admin/eta-watch`).
- Recipient (`notify.recipient`) and merchant (`notify.merchant`): once per delivery each, only
  when predicted at least `notify.minDelayMinutes` late. Dispatch publishes
  `dispatch.delivery-delayed.v1`; notifications queues the `delayed` SMS (new time on the
  Market clock, in the recipient's language when the translation has the text) and a
  `delivery.delayed` webhook to subscriptions that name it (body `data.status` is `DELAYED`,
  with `dueAt`, `estimatedArrivalAt`, `lateMinutes`). Merchants must subscribe to the new type.

## Rescue

- A dispatcher: `GET dispatch/admin/deliveries/:id/rescue-options` (free couriers near the
  pickup, soonest at the drop-off first, minutes saved, suggestion), then
  `POST dispatch/admin/deliveries/:id/rescue` `{courierId, vehicle}`. Works until pickup
  (409 `dispatch.rescue-not-possible` after). Audited as `dispatch.job.rescued`.
- Automatic (`autoRescue.state`): `off`, `shadow` (records the choice on the board, moves
  nobody; the default in AU) or `on`. Only at-risk/late deliveries a courier is heading to the
  pickup for, or that nobody took (EXHAUSTED); never "manual only" or a dispatcher's own
  assignment; at most `maxPerDelivery` moves; only when the new courier saves
  `minGainMinutes`; to employees on shift only while `employeesOnly` (a contractor never got an
  offer). Cold goods first. Audited as the system.
- Moving a parcel after pickup (courier handover) is not built.

## Metrics

`drive_dispatch_eta_watch_deliveries{market,state}` and
`drive_dispatch_rescues_total{market,method=manual|automatic|shadow}`.
