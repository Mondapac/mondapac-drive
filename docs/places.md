# Places: address memory and geofence arrival (work package 94)

Module `apps/api/src/modules/places` owns the `places` schema. It remembers, per address and
Market, courier notes, an access code, entrance and parking points and a learned pin, and records
arrival when a courier dwells inside the stop's geofence. Nothing here penalises a courier.

## Settings (Settings > Places, market config section `places`)

Every change of this section needs a second admin's approval, because automatic arrival starts the
merchant's waiting fee.

- `autoArrival`: `mode` off | shadow (measure only, the default) | on; radius, dwell time, maximum
  accuracy, undo window.
- `notes`: enabled, access codes on/off, retention days, maximum length, `maxPerCourierPerDay`
  (per place, 24 hours; default 3, 1..20), `maxPerPlace` (default 50; the oldest go first).
- `learnedPin`: enabled, minimum and maximum samples, maximum shift from the reference point.
- `lowConfidence`: warn on/off, pin gap in metres.

## Behaviour

- `places.geofence-sweep` (every 10 s) applies an arrival only in mode `on`; the courier can undo
  it within `undoSeconds` (enforced by places and again by delivery). An undo moves the delivery
  back one status (`delivery.status-changed` is emitted, so merchant webhooks see it) and drops
  the stay from waiting time. An arrival never fires twice for the same delivery, stop and courier.
- The pin is the median of handover positions and courier corrections within `maxShiftMetres` of
  the reference point (the geocoder's own point where known, never replaced by a merchant's). One
  courier counts once (newest correction); corrections of two or more couriers decide alone,
  otherwise a correction is one sample beside the handovers.
- A correction uses the courier's live position held by tracking (fresh within 60 s and accurate),
  only at the stop they are going to or are at.

## Privacy and security

- The access code is encrypted per place (subject key). The courier view only says that there is
  one; `access-code/reveal` answers it, only at the current stop, and audits who, which place and
  which delivery. It is never in admin reads, logs or events.
- Courier changes of entrance, parking and code are audited (field names only) and the previous
  values are kept in `places.place_revisions` (no API yet). An admin removing a code also removes
  it from that history.
- Notes and codes are shared by every delivery to the same address and postcode in a Market,
  across merchants.
- `places.purge-expired` (daily) removes notes, samples, arrivals and history older than
  `notes.retentionDays`, and recomputes (or clears) the pins that lost samples.
- Geofence arrival relies on device GPS, which can be spoofed. Admins can hide notes, remove codes
  and forget pins (audited); note and correction authors are shown to them.

## Open

- Retention of the place record itself (address, entrance, parking, code) is not limited: a place
  with no recent delivery is kept until an admin clears it (follow-up, security review L3).
