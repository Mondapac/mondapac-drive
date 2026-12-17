# ADR-0003: More AI providers, and AI outside the Market's region by admin choice

**Status:** Accepted (2026-12-17, chosen by the project owner; package 85). Amends ADR-0002 points 1
and 5.

## Context

ADR-0002 let only Amazon Bedrock in Sydney run in AU, because Anthropic's own API does not pin a
processing region. The owner asked why only Bedrock, and decided on 2026-12-17 to allow both
Bedrock in Sydney and Anthropic's own Claude API in AU, and to add adapters for OpenAI and Google
Gemini. Only non-personal operational data goes to a model (ADR-0002 point 4), and every
capability stays off with caps of 0 until an admin turns it on.

## Decision

1. **Four route kinds**, each with one adapter over plain HTTPS in `platform/ai` and one server
   key: `bedrock-mantle` (`AI_BEDROCK_API_KEY`), `anthropic-api` (`AI_ANTHROPIC_API_KEY`),
   `openai-api` (`AI_OPENAI_API_KEY`, Chat Completions with `store: false`, the global host or a
   data residency host such as `au.api.openai.com`) and `gemini-api` (`AI_GEMINI_API_KEY`,
   `generateContent`, the key in a header). No provider SDK is added.
2. **Each catalogue row records where it processes data**: `region` (the pinned region, or null
   for global processing) and `location` (words the panel shows, such as `Sydney, Australia`). A
   Market file's `ai.routing.regions` may list a cloud region (`ap-southeast-2`) or a provider's
   residency area (`au`).
3. **Outside the Market's region only by admin choice.** A new setting `ai.outsideRegion` in
   Settings > AI lists the route kinds allowed to process data outside the Market's regions. A row
   in the Market's regions is usable as before; any other row only when its route kind is listed.
   The AU file starts with `anthropic-api` listed (the owner's decision); OpenAI and Gemini need an
   admin to tick them. The panel shows each route's location and whether it is in the region.
4. **The admin chooses the provider, route and fallback order per capability**: a new setting
   `ai.routes` maps a capability to at most three catalogue route ids, tried in order. A capability
   without a list uses its task type's model families as before. Only catalogue ids are accepted;
   the panel never types a model id or a host.
5. Unchanged: a row runs only once its no-retention and no-training check (`dataTerms`) is
   recorded by PR with the security tester's review; every checked-in row still has none. Spend
   caps count each row at its own price, the plan at its dearest.

## Consequences

- To run Claude direct in AU: record the zero data retention terms of the Claude Console
  organisation in `catalogue/anthropic.ts`, set `AI_ANTHROPIC_API_KEY`, and turn a capability on
  with caps. The same for OpenAI and Gemini, plus the outside-region tick for a global route.
- Gemini in Sydney (Vertex AI `australia-southeast1`) needs a service account and is not built.
- AI surfaces remain a security path: the security tester reviews every change to them.
