# Pilot end-to-end and load results (package 59, 2026-12-06)

How to run both: `test/e2e/README.md` and `scripts/load/README.md`. Both run the built API and
worker as two processes, with the edge setting of the one-VM stack (each simulated client has its
own address), against local PostgreSQL 17 + PostGIS and Redis 7. Machine: a 4-vCPU cloud
container that also ran the load generator, so CPU figures are an upper bound for the stack.

## End-to-end: 17 of 17 steps pass on AU and ZZ

Booking to offer: about 1 s when a courier is already online near the pickup. Every other step
answers in under 100 ms except the sign-ins (password hashing, by design) and the waits for the
worker (offer, tracking link end), which are 0.5 to 1 s.

The first runs found two bugs that would have broken the pilot; both are fixed in package 59:

1. **Dispatch never offered a delivery to a courier using the app.** Dispatch looked for couriers
   whose latest position named the job's service area, but the courier app's pings carry no
   service area, so automatic dispatch found nobody and every job ran out of rounds. Only manual
   assignment from the panel worked. Dispatch now finds couriers by position alone; fleet's
   availability already limits them to the job's service area.
2. **Payouts left every non-delivered status change unsettled.** Its subscriber returned without
   recording the event, so the dispatcher retried each one 10 times and then dead-lettered it:
   about five dead letters per delivery, which would have buried real ones and fired the
   dead-letter alert all day. Payouts now acknowledges the statuses it ignores.

## Load

A "pilot day x3": the run uses 12 bookings a minute (720 an hour, far above a pilot's expected
peak), 3 quotes per booking, and couriers sending a position every 5 s and polling their offer
every 5 s.

| Run | Couriers | Bookings/min | Requests/s | Delivered | Errors | API CPU (1 core) | Worker CPU |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Pilot day x3 | 200 | 12 | 78 | 54 of 54 | 0 | 44 % | 10 % |
| Stress | 400 | 30 | 150 | 71 of 71 (2 offers lost to the timeout and re-offered) | 2 expected 409/410 on late accepts | 79 % | 17 % |

p95 latency in ms (200 couriers / 400 couriers):

| Route | 200 | 400 |
| --- | --- | --- |
| `POST /tracking/courier/pings` | 33 | 118 |
| `GET /dispatch/courier/offers/current` | 29 | 112 |
| `POST /delivery/quotes` | 44 | 85 |
| `POST /delivery/deliveries` | 61 | 141 |
| `POST /dispatch/courier/offers/:id/accept` | 39 | 137 |
| `POST /delivery/courier/deliveries/:id/events` | 48 | 133 |
| `POST /delivery/courier/deliveries/:id/proof-photos` | 51 | 127 |
| `PUT /fleet/courier/me/shift` (all couriers at once) | 1607 | 3485 |
| Dispatch latency, booking to offer sent | 988 | 1194 |

The first booking and quote of a run take 1.6 to 3.8 s (p99): the first request warms the
process.

### First bottleneck

1. **The single API process's CPU.** At 150 requests a second it used 79 % of one core; it will
   saturate at roughly 180 to 190 requests a second, which is about 500 couriers at today's ping and
   poll intervals. A pilot of up to 200 couriers has more than 2x headroom. Next step when needed:
   a second API container behind Caddy (the API is stateless; Redis holds live positions).
2. **Going online in a burst** (`PUT /fleet/courier/me/shift`): 1.1 to 3.5 s when hundreds of
   couriers start together ([#77](https://github.com/Mondapac/mondapac-drive/issues/77)). Real
   shifts are spread out, so not a pilot problem.
3. **Memory:** the API peaked at about 640 MB and the worker at 600 MB. With the panel, the track
   page and Caddy, the pilot VM needs at least 4 GB of RAM (2 GB is not enough).

### Operational findings

- **Courier onboarding is limited to 10 invitations an hour per office address** (the identity
  invitation mail budget, [#76](https://github.com/Mondapac/mondapac-drive/issues/76)). Plan an
  onboarding day around it, or raise the budget for signed-in admins.
- **When no courier is near at booking time,** the job waits for its next round (about 30 s in AU)
  before it offers again; an offer a courier lets expire goes to the next courier after the offer
  timeout. Both behave as designed.
- **Rare `invitation.rejected`** on accepting the newest invitation while many are sent at once
  (4 of 600 in the runs; [#78](https://github.com/Mondapac/mondapac-drive/issues/78)).
