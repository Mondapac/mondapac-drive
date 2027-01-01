# Feedback: the interactive tracking page and ratings (package 95)

The `feedback` module (apps/api/src/modules/feedback, schema `feedback`) holds what the
recipient and the courier say about a delivery. Every part is a Market setting in
**Settings > Tracking page** (section `tracking-page`, two admins because tips are money).

## The recipient (no login)

The tracking link's token is the credential. The track app (apps/track) relays the page's calls
to `/feedback/links/:token` from its own server: same-origin writes only, JSON bodies of at most
8 KB rebuilt field by field, its own per-address budget, and only the fields the page reads go
back to the browser. An unknown, malformed, expired or other-Market token answers one 404.

| Action | When | Notes |
| --- | --- | --- |
| Instructions, safe place, leave-at-door or hand-to-me | while it runs, not at the door | `preferences.maxChanges`, `maxLength`; the courier app shows them |
| Reschedule / redelivery | before pickup / after a failed attempt | windows in the Market's day and time zone; sent to the merchant as the `delivery.recipient-request` webhook; an operator marks it done or declined |
| Proof photo | after delivery, `retention.proofPhotoDays` | streamed with its image type only |
| Rating 1-5 with tags and a comment | after delivery, `ratings.windowDays` | once |
| Problem report | until `windowDays` after the end | `feedback.problem-reported.v1` event for the incidents module (package 92) |
| Tip | after delivery, `tips.windowHours` | 100 % to the courier; answers 503 `feedback.tip-unavailable` until package 105's gateway binds `TipCheckout` |

The page language is `?lang=`, else the booking's recipient language, else `Accept-Language`,
else the Market's first, always from the Market's `languages` list. The page ships English,
Persian, Arabic, Urdu and Turkish; Persian, Arabic and Urdu render right to left.

## The courier

`GET /feedback/courier/deliveries/:id` shows the recipient's wishes while the delivery runs;
`POST .../ratings` rates the pickup (once picked up) and the drop-off (once ended). Own delivery
only; another courier's answers 404.

## The panel

`/feedback`: the review list (ratings at or below `ratings.reviewAtOrBelow`), all ratings,
problems, requests, tips and a summary per target, courier and seller. The sellers' pickup
ratings feed the seller scorecard by seller key (pickup contact name, trimmed and lowercased).
A low score only opens a review for a person: **nothing restricts a courier automatically**
(Fair Work). Keys: `feedback.feedback.view` (operator, dispatcher) and
`feedback.feedback.manage` (operator); closing is audited.

## Retention

`feedback.purge-expired` (daily) deletes instructions after `retention.instructionsDays` and
ratings, problems and requests after `retention.feedbackDays`. Tips are kept.

## Not yet

- The instructions are kept per delivery; copying them into package 94's place record is a
  follow-up.
- Chat on the page comes with package 90; the incidents subscriber for problem reports with
  package 92's module; the tip gateway with package 105.
