# Dispatch board (handoff 63)

The panel's `/dispatch` page runs the day from one screen: five queues sorted by urgency, the
live map and the selected delivery with the couriers nearest its pickup.

## Reads (dispatch, admin cookie)

| Route | Rule | Answers |
| --- | --- | --- |
| `GET /dispatch/admin/board` | `dispatch.job.view` | Jobs WAITING, OFFERING, ASSIGNED, EXHAUSTED (oldest first, at most 500, `truncated`): status, round, offers still out (courier, expiry), assignment, pickup point (4 decimals). Plus `settings`: `offerTimeoutSeconds`, `maxRounds`, `onDemandTargetMinutes`. No drop-off, suburb, postcode or address. |
| `GET /dispatch/admin/deliveries/:id/couriers` | `dispatch.job.assign` | At most 5 couriers available in fleet, within the search radius of the pickup and able to carry the parcel, nearest first: vehicle, cold box, distance (m), idle since, `declined`, `offeredNow`. Never a position. Empty once collected or cancelled. |

Both are read-only use cases (`ViewDispatchBoard`, `SuggestCouriers`). The board acts through
the existing routes: assign and redispatch (dispatch), cancel (delivery).

## Queues

The panel joins delivery's list (open statuses, up to 3 pages of 100) with the board answer:

- **Exceptions**: delivery flag (cold-chain breach, no courier accepted), job EXHAUSTED,
  DELIVERY_FAILED, or late (past due, not while returning).
- **Picked up**: PICKED_UP, AT_DROPOFF, RETURNING.
- **Assigned**: ASSIGNED, AT_PICKUP or job ASSIGNED.
- **Offering**: job OFFERING with an offer not yet lapsed (round and seconds left).
- **Unassigned**: everything else (scheduled jobs WAITING, offering between waves).

Due time: a scheduled delivery at its window's end; on demand at booking plus the Market's
`dispatch.onDemandTargetMinutes` (AU 60, ZZ 45).

## Live updates

The page reads again every 10 s (`router.refresh`, no change stream yet); couriers come from the
live map's SSE stream. A delivery entering Exceptions raises a badge and, once the dispatcher
turns sound on, the panel chime. Keys: j/k move, a assigns the best suggestion (nearest who did
not decline), r redispatches an exhausted job, x ticks. Bulk: redispatch ticked exhausted jobs,
or assign ticked deliveries to one courier (each keeps its quoted vehicle).

The panel server keeps rounded drop-off points (no address) in memory, at most 3000, so a
refresh does not read each delivery's detail again.
