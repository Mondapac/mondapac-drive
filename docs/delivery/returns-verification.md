# Returns, multi-seller orders and the ID check (package 102)

Settings: panel **Settings > Returns and ID checks**, section `returns-verification`. A change
needs a second admin (return fees are money). Defaults come from `config/markets/<CODE>.json`
under `delivery.returns`, `delivery.consolidation` and `delivery.verification`.

## Returns (reverse pickup)

- Booked through the normal booking route with a `return` field (`docs/delivery/carrier-api.md`).
  The marketplace books one when an RMA is approved; Drive does not call the marketplace for it.
- Return types with their own fee and on/off switch; `scheduledOnly` asks for a window;
  `maxDaysAfterDelivery` limits returns of a delivery Drive delivered.
- Stored in `delivery.delivery_terms` (kind, return type, RMA reference, original delivery,
  fee). The panel's delivery page shows it and links the original and its returns.

## Multi-seller orders (consolidation)

- Bookings of one merchant with the same `orderReference` form one order to one customer.
- Mode `off` / `shadow` / `on` (AU shadow, ZZ on). In `on`, when the first part is assigned,
  dispatch assigns the other parts still being offered to the same courier and vehicle
  (`dispatch.keep-order-together`); a part excluded from dispatch, manual-only or already taken
  is left alone. `shadow` only logs what it would have done. A manual decision always wins.
- The courier app shows "Pickup N of M". The scheduled planner does not yet group the parts
  (follow-up).

## ID check at the door

- A booking's `itemCategories` decide whether the drop-off needs an ID check and the minimum
  age (the highest of its categories).
- The courier records the check at the drop-off (`POST /delivery/courier/deliveries/:id/id-check`):
  method, document type, expiry, the birth date when an age applies, optionally the last 4
  characters. The server checks the age on the Market's local date. **The birth date is never
  stored**; only the outcome, method, document type, whether the age was confirmed and, while
  `keepLast4AndExpiry` is on, the last 4 characters and the expiry.
- `delivered` is refused with `verification.required` until a check of the current attempt
  passed. A refusal needs a reason; it fails the delivery and, while `refusalReturns` is on,
  starts the return to the pickup.
- ID photos are off by default (`storeIdImages`). When on, the courier may upload up to 3 photos
  (JPEG/PNG, 5 MB) to private storage; they are deleted hourly after `imageRetentionDays` (max
  90). An admin with the proof-photo permission can open one; every opening is audited
  (`delivery.id-image.viewed`).
- Fair Work: a refused check never penalises the courier.
