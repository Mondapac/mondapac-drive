# Brisbane pilot: go / no-go list

Status on 2026-12-06, after package 59 (end-to-end run, load run and security sweep). Plain
English for the owner; the evidence is in `load-and-e2e.md` and `security-sweep.md` next to this
file. Tick an item only when it is done on the real pilot stack, not on a laptop.

**Overall: NO-GO today, close.** The core works end to end and has room for 200+ couriers.
What is missing is mostly accounts only the owner can open, three code items, and a privacy
decision.

## 1. Already done (green)

- [x] One delivery runs end to end through the real API: marketplace booking, automatic offer
      to the nearest courier, accept, cold-chain reading at pickup, PIN at the door, merchant
      webhook, recipient tracking link, courier earning (AU and ZZ).
- [x] Two pilot-breaking bugs found and fixed (automatic dispatch never reached app couriers;
      payouts dead-lettered every status change).
- [x] Load: 200 couriers online for a "pilot day x3" with no errors and every request under
      0.15 s at p95; 400 couriers still fine. First limit: one API process at about 500 couriers.
- [x] Security sweep: no Critical or High issue; the shared rate-limit bucket behind Caddy is
      fixed, admin routes are closed on the public API address, tracking tokens are out of logs.
- [x] Deploy images and one-VM stack, S3 storage and key management adapters (packages 52, 53).
- [x] Metrics, alert rules and log redaction of personal data (package 58); agent hub backend
      and panel (packages 56, 57).

## 2. Must be done before the first real delivery (blocking)

Code (Claude's threads):

- [ ] Merge the recipient tracking page (PR #62) and put its container on the private network
      ([#72](https://github.com/Mondapac/mondapac-drive/issues/72)).
- [x] Panel sign-in forms must post, never put a password in the address bar
      ([#70](https://github.com/Mondapac/mondapac-drive/issues/70)): every panel form posts, and a
      page answers a no-JavaScript POST with a 303 back to itself.

Owner decisions and accounts:

- [ ] **Hosting:** pick the provider and an Australian region (recommended: a Sydney VM with
      **at least 4 GB RAM** plus managed PostgreSQL, about US$30-60 a month).
- [ ] **Domain names** for the API, panel and tracking page.
- [ ] **Twilio** (Australian sender): without it recipients get no SMS, so no PIN and no tracking
      link; couriers would have to prove every delivery with a photo.
- [ ] **Google Maps API key** (restricted, with a daily quota): without it ETAs and prices use
      straight-line distance.
- [ ] **Stripe Connect** (test mode is fine for the pilot) to pay couriers.
- [ ] **Real AU support phone number** (the app shows a placeholder today).
- [ ] **Recipient data retention:** decide how long recipient names, phones, addresses and proof
      photos are kept (suggestion: 90 days after the delivery ends) and write the purge steps
      ([#71](https://github.com/Mondapac/mondapac-drive/issues/71)). Required by the Privacy Act.

Operations (Kazem, on the real stack):

- [ ] Generate the stack secrets (`deploy/scripts/generate-secrets.sh`, now including
      `AGENTS_KEY`) and the sealed root key; back the root key up offline.
- [ ] Database over verified TLS (`sslmode=verify-full`) to the managed PostgreSQL.
- [ ] Create the first admin; set the panel's admin origin for AU.
- [ ] Restore a backup once, as a drill.
- [ ] Run `pnpm e2e:pilot` against a staging copy and one real test delivery on the stack.

## 3. Should be done in the first weeks of the pilot (not blocking)

- [ ] **AI suggestions** (package 84, docs/adr/0002) ship off. To use them: record the Bedrock
      Sydney rows' no-retention and no-training terms in the route catalogue (reviewer named), set
      `AI_BEDROCK_API_KEY`, then an admin switches a suggestion on in Settings > AI with a model
      and caps above 0.

- [ ] Grafana Cloud account in an AU region and an alert contact (email or SMS).
- [ ] Expo account for courier offer push (couriers poll every 5 s until then).
- [ ] Apple and Google Play accounts for the courier app (APK side-loading works for a closed
      pilot).
- [ ] Courier onboarding limit: 10 invitations an hour per office address; plan the onboarding
      day or raise it ([#76](https://github.com/Mondapac/mondapac-drive/issues/76)).
- [ ] Low-severity follow-ups: [#73](https://github.com/Mondapac/mondapac-drive/issues/73),
      [#74](https://github.com/Mondapac/mondapac-drive/issues/74),
      [#75](https://github.com/Mondapac/mondapac-drive/issues/75),
      [#77](https://github.com/Mondapac/mondapac-drive/issues/77),
      [#78](https://github.com/Mondapac/mondapac-drive/issues/78), and 52b/53b's follow-ups
      (image digests, memory limits, key re-wrap job).
