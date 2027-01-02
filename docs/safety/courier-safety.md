# Courier safety (package 91)

Module `apps/api/src/modules/safety`; panel `/safety` (Alerts, Reports, Unsafe zones) and
Settings > Courier safety; courier app `apps/courier/src/safety`.

## What it does

- **Emergency button** (courier app, slide to confirm): dials the Market's emergency number
  (`safety.emergency.dialNumber`, file only: AU `000`) and opens an emergency alert with the
  courier's position and job for ops. One open emergency per courier; a second press updates
  it. A press is always recorded, even with the button hidden by setting. On-call staff
  (`safety.emergency.onCallEmails`) get a mail with ids, kind and time only; the sweep retries
  a failed mail.
- **Emergency contact**: name, phone, relation; shown to ops only on an alert's detail.
- **Check-in timer**: at night (`checkIn.nightStart`..`nightEnd`, Market time) or at a place
  ops flagged, the courier confirms every `intervalMinutes`; a missed check-in past
  `graceMinutes` opens an alert. State `off | shadow | on`, default `shadow` (nothing asked).
- **Safety report**: the courier reports a stop (kind, note) and can ask "don't send me there
  again". Dispatch then offers them jobs within `avoidRadiusMetres` of that stop last
  (`avoidMode: last`) or never (`exclude`) for `avoidDays`. Never counts against ranking or
  pay (Fair Work rule). Ops review reports and may flag the place for `flagDays` (check-ins).
- **Unsafe zones**: an admin marks an area or a circle unsafe with a reason until a time
  (at most `zones.maxHours`). Dispatch holds jobs touching it for a dispatcher (no offers);
  couriers within `noticeRadiusMetres` see a notice. Manual assignment is never blocked.
- **Long-stop watch**: a courier on a job who stays within `stillRadiusMetres` for
  `stillMinutes` away from their stops is asked "are you OK?"; no answer in `answerMinutes`
  opens the alert to ops. State default `shadow`: recorded only (closed, no position).
- **Night outside-light reminder**: `nightDrop.text` is added to the recipient's on-the-way
  and arriving SMS at night. Words and plain punctuation only (no digits, links, addresses);
  changing it needs two admins.

## Privacy

Positions are stored only while the courier is on their own job or has an active alert, one
row per courier, deleted after `positionRetentionHours`. An alert keeps the shared position
only while active: resolving or answering clears it, and the sweep clears any left on closed
alerts past the retention. Opening an alert's detail (position, contact) is audited
(`safety.alert.viewed`, flags only). Lists never carry the position.

## Permissions

`safety.courier.use` (couriers), `safety.alert.view`, `safety.alert.respond`,
`safety.zone.manage` (operator: view + respond; dispatcher: all three).

## Known follow-ups

- Emergency route shares the per-origin `default` rate limit class (fails closed); a separate
  class that fails open needs a platform change.
- Courier app timers pause in the background (heartbeat not in the background task); no
  background notification for check-ins or long-stop checks yet.
- Reports keep the customer address without a retention; courier notices carry admin ids;
  table-wide UPDATE grants (security review L1-L7).
