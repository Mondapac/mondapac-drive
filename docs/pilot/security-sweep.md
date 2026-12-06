# Pre-pilot security sweep (package 59, 2026-12-06)

Hassan (security-tester) reviewed the whole system, then package 59's own pull request (approve with follow-ups, all done), on `main` at 5c764dc plus package 59's changes,
before any real courier or recipient data. Not covered: the code of PRs still open that day (#62
recipient tracking page, #64 agent panel, #67 observability); only their deploy interaction.

## Verdict

No Critical or High finding. Authorisation is consistently sound: every controller declares its
population, ownership comes from the session actor and never from the path, the actor's Market
must match the request's, other owners' records answer `not-found`, raw SQL is an allow-listed
parameterised set, and the outbound webhook SSRF guard checks every resolved address. The system
is fit for a closed pilot once the items under "Blocks the pilot" below are done.

## Findings

| Id | Severity | Area | Status |
| --- | --- | --- | --- |
| Edge | High impact (availability) | Behind Caddy every courier and merchant shared one sign-in and rate-limit bucket: about 30 bad sign-ins would lock the whole fleet out | **Fixed in package 59** (`EDGE_CIDRS`, `EDGE_CLIENT_ADDRESS_HEADER`) |
| S59-01 | Medium | Caddy's access log kept tracking tokens in URL paths | **Fixed in package 59** (log filter) |
| S59-02 | Medium | Panel auth forms without `method="post"` can put a password in the URL before hydration | Fixed, [#70](https://github.com/Mondapac/mondapac-drive/issues/70) |
| S59-03 | Medium | Admin and agent cookie routes reachable from the internet on the API host, bypassing the panel BFF | **Fixed at the edge in package 59** (Caddy 404); guard-level fix [#73](https://github.com/Mondapac/mondapac-drive/issues/73) |
| S59-04 | Medium | No retention or purge of recipient personal data and proof photos (APP 11.2) | Open, [#71](https://github.com/Mondapac/mondapac-drive/issues/71); a written period and manual procedure block the pilot |
| S59-05 | Medium | `track` container cannot prove client addresses in the stack once #62 merges | Open, [#72](https://github.com/Mondapac/mondapac-drive/issues/72), blocks the tracking page |
| S59-06 | Low | `EDGE_CIDRS` accepted ranges up to /16 | **Fixed in package 59** (hosts only) |
| S59-07 | Low | No end-to-end test of the edge setting | **Fixed in package 59** |
| S59-08 | Low | Production accepts a remote database without verified TLS | Open, [#74](https://github.com/Mondapac/mondapac-drive/issues/74) |
| S59-09 | Low | `next` 16.4.2, `multer` 2.4.0 advisories (not reachable / low) | `next` 16.4.6 done; `multer` open, [#75](https://github.com/Mondapac/mondapac-drive/issues/75) |
| S59-10 | Low | `AGENTS_KEY` missing from env template, generator and go-live | **Fixed in package 59** |
| S59-11 | Info | `/health/ready` public and uncapped | **Fixed in package 59** (Caddy 404; `/health` stays for uptime monitors) |
| S59-13 | Info | Dot segments in the raw path could slip past the Caddy matcher, which sees the cleaned path (no current route reachable) | **Fixed in package 59** (Caddy 400 on `/.` and `%2e`) |
| S59-14 | Low | Upper-case tracking paths and `Referer` headers kept tokens in Caddy's log | **Fixed in package 59**; the tracking page (#62) should also send `Referrer-Policy: no-referrer` |
| S59-15 | Medium (tooling) | The e2e and load scripts passed real provider keys from a developer's shell to the stack | **Fixed in package 59** (provider variables dropped, as the dev seed does) |
| S59-16 | Low | Without the service-area filter, busy or other-area couriers could fill the nearest-positions list | **Fixed in package 59** (positions over-fetched 3x, capped by the Market) |
| S59-12 | Info | Anyone who knows a courier's email can lock that courier out for an hour (account bucket) | Accepted for a closed pilot; alert on account blocks |

## OWASP Top 10 (2021)

| Item | Status after package 59 |
| --- | --- |
| A01 Broken access control | Pass at the edge; guard-level BFF requirement open (#73) |
| A02 Cryptographic failures | Partial: database TLS not enforced in code (#74); recipient fields rely on disk encryption |
| A03 Injection | Pass |
| A04 Insecure design | Partial: no recipient data retention (#71) |
| A05 Security misconfiguration | Partial: image digests not pinned (52b L6); admin origins set at go-live |
| A06 Vulnerable components | Partial (#75) |
| A07 Identification and authentication | Pass (#70 fixed, edge buckets fixed) |
| A08 Software and data integrity | Pass (signed webhooks, raw-body checks, audit chain) |
| A09 Logging and monitoring | Pass (#67 merged: log redaction, alerts) |
| A10 SSRF | Pass |
