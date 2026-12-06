# Observability: metrics, logs and alerts

What Drive exposes for monitoring (package 58), how to collect it at no cost for the Brisbane
pilot, and what to do when an alert fires. The go-live alert list is in
[go-live.md](go-live.md#alerts); the rules themselves are in
[alerts/drive-alerts.rules.yml](alerts/drive-alerts.rules.yml).

## What the processes expose

| Signal | Where | Notes |
| --- | --- | --- |
| Liveness | `GET /health` on the api port | Process up; checks nothing else |
| Readiness | `GET /health/ready` on the api port | Answers 503 when the database is unreachable |
| Metrics | `GET /metrics` on `METRICS_PORT` (api and worker) | Prometheus text format. **Internal only**: never published, never behind the public proxy |
| Logs | stdout, one JSON line per event (pino) | Lines that need a person carry `alert: true` |

`METRICS_PORT` unset: no metrics listener (the default). `METRICS_HOST` is `127.0.0.1` by
default; set `0.0.0.0` only when the scraper runs on another host of a private network (a
Compose network, a VPC). The listener answers `GET /metrics` and nothing else, and runs no
guard: whoever reaches the port reads the numbers, so the port must not be reachable from the
internet. The numbers hold no personal data: route templates (never paths), Market ids,
module and job names, statuses and counts.

### The metrics

| Metric | Process | Meaning |
| --- | --- | --- |
| `drive_http_requests_total{method,route,status}` | api | Answered requests; `route` is the template (`/fleet/admin/couriers/:id`), `unmatched` when no route matched |
| `drive_http_request_duration_seconds{method,route}` | api | Histogram of answer times |
| `drive_outbox_oldest_unpublished_age_seconds{module,market}` | worker | Age of the oldest event the relay found waiting in a module's outbox (0: none) |
| `drive_outbox_published_total{module,market}` | worker | Events relayed |
| `drive_event_deliveries_total{market,module,outcome}` | worker | Deliveries to subscribers: `delivered`, `retry`, `dead` (dead letters) |
| `drive_job_runs_total{job,market,outcome}` | worker | Scheduled job runs, `ok` or `failed` |
| `drive_couriers_on_shift{market,shift}` | worker | Couriers `online`, `on_delivery`, `paused` (every minute) |
| `drive_courier_jobs_stuck{market}` | worker | Courier jobs open more than 12 h after assignment (every 15 min) |
| `drive_dispatch_offers_recent{market,status}` | worker | Offers sent in the last hour, by status now (acceptance = ACCEPTED / (ACCEPTED + DECLINED + EXPIRED)) |
| `drive_dispatch_assignments_recent{market}` | worker | Jobs assigned in the last hour |
| `drive_dispatch_time_to_assign_seconds{market,quantile}` | worker | From when a job could be dispatched to its assignment, last hour: `0.5`, `0.9`, `1` (max); 0 when none |
| `drive_dispatch_jobs{market,status}` | worker | Jobs `WAITING`, `OFFERING`, `EXHAUSTED` (no courier took it) now |
| `drive_process_*`, `drive_metrics_dropped_series_total` | both | Memory, heap, uptime; label sets refused by the series cap (should stay 0) |

The domain gauges are measured by worker jobs (`fleet.report-metrics`,
`fleet.watch-stuck-jobs`, `dispatch.report-metrics`), so only the worker reports them and a
second api instance never double-counts. With more than one worker, take `max` across
instances (the rules do).

## Logs that alert

Every line with `alert: true` needs a person. Today:

| `msg` | From | Runbook |
| --- | --- | --- |
| `event-delivery.dead` | worker | [stuck-courier.md](stuck-courier.md) for a `fleet.*` subscriber, else the owning module |
| `fleet.courier-job-stuck`, `fleet.courier-jobs-stuck-more` | worker, every 15 min | [stuck-courier.md](stuck-courier.md) |
| audit chain findings (`platform/audit/audit-alerts.ts`) | api, worker | Escalate to Hassan |

Logs never hold personal data: no name, phone, email, street address or exact position. A
test (`apps/api/src/platform/logging/log-fields.spec.ts`) reads every log call in the source
and fails on such a key, and pino censors those keys (`[redacted]`) as a second line. Log by
id; look the person up in the panel.

## Free-tier setup for the pilot

Pick one. Both cost nothing at pilot scale; A gives graphs, metric alerts and log alerts, B
only "is it up" checks. A and B together is fine: B on the VM catches the case where the VM's
own agent is down.

### Option A (recommended): Grafana Cloud free + Grafana Alloy on the VM

Grafana Cloud's free account includes hosted Prometheus metrics, Loki logs and alerting, with
limits (at the time of writing roughly 10k active metric series, 50 GB of logs and 14 days of
retention; check https://grafana.com/pricing/ before relying on them). Drive's metrics are well
under 1k series for one Market.

1. Create a free Grafana Cloud stack **in an Australian region** (owner's account). Logs carry
   delivery, courier and correlation ids that the database links to people, so a stack outside
   Australia needs an APP 8 (cross-border disclosure) assessment recorded before go-live.
   Under *Connections*, create an access token with `metrics:write` and `logs:write` only.
2. Run Grafana Alloy on the pilot VM, next to the api and worker, on the same private network.
   Set `METRICS_PORT=9464` and `METRICS_HOST=0.0.0.0` on both services, do not publish 9464, and
   in the VM firewall allow 9464 from the private network only.
3. Alloy config (`/etc/alloy/config.alloy`), with the endpoints and token from step 1:

   ```alloy
   prometheus.scrape "drive_api" {
     targets    = [{"__address__" = "api:9464"}]
     job_name   = "drive-api"
     forward_to = [prometheus.remote_write.cloud.receiver]
   }
   prometheus.scrape "drive_worker" {
     targets    = [{"__address__" = "worker:9464"}]
     job_name   = "drive-worker"
     forward_to = [prometheus.remote_write.cloud.receiver]
   }
   prometheus.remote_write "cloud" {
     endpoint {
       url = env("GRAFANA_PROM_URL")
       basic_auth { username = env("GRAFANA_PROM_USER") password = env("GRAFANA_TOKEN") }
     }
   }
   // Logs of the api and worker only, from the journal (Docker's `journald` log driver, or
   // systemd services). Never mount the Docker socket into Alloy: it is root on the VM.
   loki.relabel "drive" {
     forward_to = [loki.write.cloud.receiver]
     rule {
       source_labels = ["__journal_container_name", "__journal__systemd_unit"]
       regex         = ".*drive-(api|worker).*"
       action        = "keep"
     }
     rule {
       source_labels = ["__journal_container_name", "__journal__systemd_unit"]
       regex         = ".*drive-(api|worker).*"
       target_label  = "service"
       replacement   = "drive-$1"
     }
   }
   loki.source.journal "drive" {
     relabel_rules = loki.relabel.drive.rules
     forward_to    = [loki.write.cloud.receiver]
   }
   loki.write "cloud" {
     endpoint {
       url = env("GRAFANA_LOKI_URL")
       basic_auth { username = env("GRAFANA_LOKI_USER") password = env("GRAFANA_TOKEN") }
     }
   }
   ```

   The job names must stay `drive-api` and `drive-worker`: the alert rules use them. Only the
   api and worker logs leave the VM: the database, Uptime Kuma and other containers are not
   shipped (their logs bypass Drive's redaction). Set the containers' log driver to `journald`
   (Compose: `logging: { driver: journald }`) and name them `drive-api` and `drive-worker`.
4. Import [alerts/drive-alerts.rules.yml](alerts/drive-alerts.rules.yml): Grafana Alerting ->
   *Alert rules* -> import from a Prometheus rules file, or
   `mimirtool rules load alerts/drive-alerts.rules.yml` with the stack's address and a separate
   rules token (`rules:write`), short-lived, used only for this and deleted afterwards. Never
   reuse Alloy's token.
5. Add one log alert rule on Loki: `sum(count_over_time({service=~"drive.*"} | json | alert="true" [5m])) > 0`,
   with the line's `msg` in the notification.
6. Contact point: the on-call email and, for `severity=page`, an SMS or push app. Test it with
   *Test* on the contact point before go-live.

### Option B: Uptime Kuma on the VM (uptime only)

Uptime Kuma is a self-hosted uptime checker (one container, its own small database).

1. Run it on the VM on a port bound to localhost or the admin VPN only; set an admin password
   on first start.
2. Monitors: HTTP(s) on the public `https://<api host>/health/ready` every 60 s (alert after
   2 failures); HTTP keyword on `http://worker:9464/metrics` (the
   worker is up and serving metrics), from inside the private network. Use the keyword
   `drive_process_uptime_seconds`.
3. Notifications: email or a push app. It sends no metric or log alerts: use Option A for those,
   or at minimum read the worker log for `alert: true` lines daily during the pilot.

## When an alert fires

### An api or worker is down

`DriveApiDown`, `DriveWorkerDown`. Check the container or service status and its last log
lines; restart it. A worker that exits at start logs why (configuration, database role or
isolation self-check). If the database is down, `/health/ready` answers 503 on every api
instance: fix the database first. While the worker is down no event is relayed, no offer
expires and no job runs; everything resumes when it is back (nothing is lost, the outbox
holds it).

### Server errors or slow answers

`DriveApiServerErrors`, `DriveApiSlow`. Find the route in the dashboard
(`drive_http_requests_total` by `route` and `status`), then the error lines of that route in
the api log (by `correlationId`). Database errors log their SQLSTATE and constraint. Slow
answers across all routes usually mean the database or Redis; one slow route, its downstream
(Google routing, Stripe).

### Outbox lag

`DriveOutboxLagging`. The worker is up but a module's events are not being relayed. Look in
the worker log for `outbox.lagging` and `outbox.relay-pass-failed` lines. A relay pass that keeps
failing names its error type; restart the worker once, then escalate to Hossein with the module
and the error type.

### A scheduled job keeps failing

`DriveScheduledJobFailing`, `DriveStuckJobWatchNotRunning`. The worker log has `job.failed` lines
with the job, the Market and the error type. A job refused with `access.denied` is a code bug
(escalate to Hossein); a database error follows the database. While `fleet.watch-stuck-jobs`
fails, run the monitoring query in [stuck-courier.md](stuck-courier.md) by hand every 15 min.

### Deliveries with no courier

`DriveDispatchExhausted`, `DriveSlowToAssign`, `DriveLowOfferAcceptance`,
`DriveNoCouriersOnline`. Open the panel: Deliveries -> Attention lists the jobs no courier took.
A dispatcher assigns a courier by hand or restarts offering. If couriers are online but decline,
check the offer pay and distance of a few declined deliveries (the delivery's dispatch card in
the panel) and tell the owner. If nobody is on shift, call the couriers rostered for the day.
