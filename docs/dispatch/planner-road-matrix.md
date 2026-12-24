# Planner on a road matrix (handoff 83)

The scheduled planner orders a route's stops (nearest neighbour, then 2-opt, every drop-off after
its pickup) and estimates its arrival times. Before handoff 83 both used straight lines times the
Market's `roadFactor` at its `averageSpeedKmh`. Now they can use road seconds and metres from the
self-hosted OSRM's `table` service (`OSRM_URL`, no per-call cost; never Google).

## Setting: `dispatch.planner.roadMatrix` (Settings > Planner > Route order on road times)

| Leaf | Default | Meaning |
| --- | --- | --- |
| `state` | `off` (AU file: `on` since 2026-12-24 after a week of shadow, ZZ: `on`) | `off`: straight lines as before. `shadow`: routes keep the straight-line order and times; the planner shows the road estimate beside each route and the minutes a road order would save. `on`: auto-plan and every hand change order and time routes on road seconds. |
| `timeoutMs` | 2000 | How long one matrix call may take. |
| `maxPoints` | 100 | Most distinct places in one call (OSRM's own table limit is 100). |
| `cacheSeconds` | 300 | How long a matrix is reused for the same places, in this process. |
| `maxCallsPerRequest` | 25 | Most matrices one planner page or auto-plan asks; routes past it stay straight. |
| `concurrency` | 4 | Most matrix calls of one Market waiting on OSRM at once; more queue. |

## How it works

- Matrices are fetched before the unit of work, so no database transaction waits on the network.
- Auto-plan asks one matrix for the window's deliveries when their places fit `maxPoints`, else one
  per straight-line group; legs no matrix holds stay straight. The route fit (does it end inside
  the window) uses the same travel, so late deliveries are judged on road times when on.
- Moving a delivery by hand asks one matrix for each route the move changes.
- The day view asks one matrix per route (cached), to show the source (`estimateSource`: `road` or
  `straight`) and, in shadow, `shadow { minutes, distanceMetres, lateDeliveryIds, savedMinutes }`.
- Fallback per route to the straight line when: the state is off, `OSRM_URL` is unset, the route's
  vehicle is a bicycle (OSRM serves the car profile), the places exceed `maxPoints`, OSRM times out,
  fails or the per-Market circuit breaker is open, or OSRM finds no table.
- Protection (security review): identical calls in flight are joined; the cache is LRU, bounded
  to 500 matrices and 500k cells, expired entries dropped on insert; legs over a day or 2000 km
  are ignored; a move past its cut-off sends nothing to OSRM.
- Locked routes (changed by hand, package 81) are never re-planned by auto-plan, whatever the state.

## Metrics

- `drive_planner_road_matrix_total{market, outcome}`: `road`, `cached` or the fallback reason.
- `drive_planner_shadow_routes_total{market}` and `drive_planner_shadow_saved_minutes_total{market}`:
  routes planned in shadow and the road minutes a road order would have saved.

## Not yet

- The courier's start position is not in the matrix: the estimate starts at the first pickup at the
  window's start, as before.
- The courier app's route times (`GET /dispatch/courier/route`) still use straight lines.
