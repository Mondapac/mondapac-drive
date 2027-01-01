# Assistant: courier help and support copilot (package 103)

Module `apps/api/src/modules/assistant`. Drive ADR-0002 and ADR-0003 apply.

## What goes to a model, and what never does

| Feature | Model | Data sent |
| --- | --- | --- |
| Courier help | none | nothing |
| `assistant.delivery-summary` | yes, on a click | delivery's `delivery-timeline` allow-list (the same as "why is this delivery late") |
| `assistant.reply-draft` | yes, on a click | the same, plus the audience (`merchant` or `recipient`) and the reply language |

Never sent: names, phones, addresses, coordinates, PINs, photos, notes, ids, incident evidence,
the text of any message, and the courier's help question. The question is only compared with the
articles in memory: it is sent in a POST body, never in a URL, and is not stored or logged (the API
and Caddy also drop query strings from request logs). Only its first 20 distinct words are
compared. Suggestions are
never stored and change nothing; a human copies and sends them. An answer with a link or domain
name, 8 or more digits in a run, a control character or more characters than the setting is refused (`ai.failed`).

Not built: model answers for couriers, drafting an incident outcome, replying to a message's text.

## Settings

- Settings > Assistant (`assistant` section, one admin, operations key, audited): help on/off,
  results and question length, reply languages, answer lengths, articles. Defaults in the Market
  file; help is off. All articles are one value, so together they are at most 48,000 bytes (the
  settings change of this section may be 60,000 bytes in HTTP and 64 KiB in the database).
- Settings > AI: each capability's switch, route and caps. Off and 0 by default.

An article title or body may not hold a web address, a domain name or a phone number (8 or more
digits): the only number a courier sees is `{{supportPhone}}`.

Article placeholders (`{{name}}`): payoutCadence, payoutWeekday, payoutTime, minimumPayout,
waitingFreeMinutes, waitingPerMinute, waitingMaxPaidMinutes, offerTimeoutSeconds,
maxPinAttempts, chilledMaxCelsius, frozenMaxCelsius, supportPhone.

## Routes

| Route | Who | Answer |
| --- | --- | --- |
| `POST /assistant/courier/help` `{ locale, q? }` | any signed-in courier | `{ enabled, articles: [{ id, topic, title, body }] }` |
| `POST /assistant/admin/help-preview` `{ locale, q? }` | `delivery.delivery.view` | the same, also while off |
| `GET /assistant/admin/copilot/status` | `delivery.delivery.view` | `{ summary, replyDraft }` |
| `POST /assistant/admin/deliveries/:deliveryId/summary` | `delivery.delivery.view` | `{ text, model, generatedAt, label }` |
| `POST /assistant/admin/deliveries/:deliveryId/reply-draft` | `delivery.delivery.view` | the same |
