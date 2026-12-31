# Fraud signals and human review (package 99)

Module `apps/api/src/modules/integrity`. It records signals that suggest cheating, groups them
into one case per courier, and leaves every action to a person. Nothing here penalises a courier
automatically (handoff 89 rule 5, Fair Work).

## Signals

| Kind | Source | Fires when |
| --- | --- | --- |
| `mock-location` | courier app report | mocked fixes since the last report ≥ `mockMinReadings` |
| `device-tampered` | courier app report | the app reports a root or jailbreak hint (the app sends `false` until a native check exists) |
| `impossible-speed` | delivered event + trail | a jump between two points, minus both accuracies, is faster than `maxSpeedKmh` (gaps under `speedMinSeconds` ignored) |
| `far-drop-off` | delivered event + trail | the last point within `lookbackMinutes` is farther than `dropOffMaxMetres` + accuracy from the drop-off |
| `no-stop` | delivered event + trail | the courier never stayed `stopMinSeconds` within `stopRadiusMetres` of the drop-off |
| `shared-device` | device report | one install used by two or more couriers within `deviceWindowHours` |
| `account-sharing` | device report | one courier on more than `maxDevicesPerCourier` installs in the window |
| `boost-abuse` | dispatch events | declines then a boosted accept, `boostMinCount` times in `boostWindowDays` |
| `tip-abuse` | (no tips feed until package 95) | off by default |
| `repeated-not-delivered` | delivery failed events | `notDeliveredMinCount` failures at one address in `notDeliveredWindowDays` |

Evidence is numbers and codes only. Device install ids and addresses are stored as keyed hashes
(HKDF from the platform secret, info `mondapac-drive.integrity.keys.v1`), never raw.

## Modes and settings

Settings > Fraud signals (`integrity` section, one admin, audited, versioned per Market; defaults
in `config/markets/<CODE>.json`). Each signal is `off`, `shadow` (recorded for tuning, no case,
nobody affected) or `on` (adds its score to the courier's open case). Everything starts in
`shadow` (tips `off`). The same signal for the same subject counts once per `repeatHours`.
`highScore` marks a case high; `retentionDays` drives the hourly purge
(`integrity.purge-expired`).

## Review

Panel `/integrity` (key `integrity.case.view`): open cases, decided cases, and the tuning tab
(counts per signal and shadow signals of the last 7 days). Opening a case is audited
(`integrity.case.viewed`). With `integrity.case.decide` an admin decides with a 3-500 character
reason (`integrity.case.decided`):

- `warn`: the panel can send the reason to the courier as a fleet message;
- `require-photo`: for `photoProofDays` the courier cannot prove a delivery with the PIN
  (`423 delivery.photo-proof-required`); the courier app switches to photo proof. Delivery reads
  this straight from the integrity store (no courier key involved), and a failed read asks for
  a photo. The purge keeps a case while its photo proof runs, and `retentionDays` must be at
  least `photoProofDays`;
- `suspend`: needs `fleet.courier.decide` as well (a separate use case, so a case never says
  "suspended" for a courier nobody could suspend); the panel suspends through fleet first, then
  records the decision;
- `dismiss`: no action.

The default seeded roles do not hold the integrity keys yet; the Platform Administrator does, and
custom roles can grant them.

## Courier app

`apps/courier/src/location/integrity*`: a random install id kept in the keystore, the count of
fixes Android marks `mocked`, reported with the background location batches at most every
15 minutes (`POST /integrity/courier/device`).
