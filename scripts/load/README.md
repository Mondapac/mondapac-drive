# Pilot load run (package 59)

`pnpm load:pilot --market AU [--couriers 200] [--minutes 3] [--bookings-per-minute 12]` runs a
Brisbane pilot day at a multiple of its expected peak against the built API and worker, as two
processes on this machine. Local only; never in Actions. Same set-up as `test/e2e/README.md`
(fresh `_test` database, Redis, built API, `export $(node scripts/dev-config.mjs)`).

What it does:

1. Seeds the Market (first admin, merchant + API key) and onboards `--couriers` couriers through
   the real routes (invitation mail to the dev seed's in-process catcher, documents, approval).
   Each courier has its own client address behind the edge header.
2. For `--minutes`: every courier is online, sends a position every 5 s (or the Market's minimum
   interval), polls its offer every 5 s, accepts after 1 to 3 s and walks the job to delivered
   with a proof photo. The marketplace asks 3 quotes per booking and books chilled and ambient
   deliveries at `--bookings-per-minute`.
3. Reports p50/p95/p99/max per route, every error by route and code, dispatch latency (booking
   answered to offer sent, from the offer's expiry), API and worker CPU and peak memory, to stdout
   and `.dev/load/report-<market>.json`.

No k6 or autocannon: plain Node `fetch`, so the run needs nothing beyond the repository. One
machine plays the load and runs the stack, so treat CPU figures as an upper bound for the stack.
Results and the first bottleneck: `docs/pilot/load-and-e2e.md`.
