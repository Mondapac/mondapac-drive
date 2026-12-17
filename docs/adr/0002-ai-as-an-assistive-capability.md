# ADR-0002: AI as an assistive capability (AI gateway lite)

**Status:** Accepted (2026-12-16, chosen by the project owner; handoff 84). Points 1 and 5
amended by ADR-0003 (more providers; outside the region by admin choice).

## Context

The owner asked to reuse the marketplace's AI gateway pattern in Drive. Drive's core decisions
(dispatch, courier pay, payouts, ETA, proof of delivery, cold chain, authentication) must stay
deterministic and auditable, and Drive holds personal data of recipients and couriers (Privacy
Act). The owner's standing rule is that every automatic or smart process is switched and tuned by
an admin in the panel, with manual handling always possible.

## Decision

1. Drive copies a **lite** version of the marketplace's `platform/ai` into
   `apps/api/src/platform/ai`: capability registry, gateway `status`/`run`, Anthropic Messages
   provider over plain HTTPS (Anthropic API and Amazon Bedrock), a checked-in route catalogue,
   router with circuit breaker and fallbacks, personal-data masker, per-call usage rows and
   reserved spend on day and month caps, and a server kill switch. Not copied: own-model and
   shadow routing, evaluations, playground, assistant chat, tools, streaming, seller switches.
2. **AI only suggests text.** A capability is admin-only, runs on a click, answers plain text
   checked by its schema (length, no link, no control character) and labelled "AI suggestion".
   The answer is never stored and never changes a record. Dispatch, pay, payouts, ETA, proof of
   delivery, cold chain and authentication never call the gateway (a dependency-cruiser rule).
3. **Off by default.** Each capability is a switch in Settings > AI (`ai` section, operations
   key, one admin, audited) and is off in every Market file; every spend cap (Market day, Market
   month, capability day) defaults to 0, and 0 allows nothing. There is an emergency stop per
   Market and `AI_KILL_SWITCH` per server. Off, over budget or any error: the button is hidden or
   answers "not available", and the page works as without AI.
4. **Only non-personal operational data goes to a model** (owner decision 2026-12-16). Data
   categories are declared per capability and only these exist:
   - `ops-report-aggregates`: a report's counts, rates, minutes and reason codes by service area;
     no money, seller, courier or recipient.
   - `delivery-timeline`: one delivery's statuses with minutes since booking, suburbs, vehicle
     type, service level targets and reason codes; never a name, phone, address, coordinates,
     PIN, photo, note, courier, merchant or reference.
   A new category needs a new owner decision and an amending ADR. The masker still masks emails,
   cards and phones in every message as a second line of defence.
5. **Data residency:** a route is usable only when its no-retention and no-training terms are
   recorded in the catalogue and it processes data in one of the Market's `ai.routing.regions`
   (AU: `ap-southeast-2`). Anthropic's own API records no region, so in AU only Amazon Bedrock in
   Sydney can run.
6. First capabilities: `reporting.ops-summary` (Reports page) and `delivery.delay-explanation`
   (delivery page).

## Consequences

- No model runs anywhere until the catalogue rows record their data terms, a server key is set
  (`AI_BEDROCK_API_KEY`, optionally `AI_ANTHROPIC_API_KEY`), and an admin switches a capability
  on with a model and caps. This is on the pilot go / no-go list as not blocking.
- CI never calls a model: tests bind a fake provider and a test catalogue, on AU and ZZ.
- AI surfaces are a security path: the security tester reviews every change to them.
- Phase 3 machine learning (ETA, demand) is not LLM work and is out of this ADR.
