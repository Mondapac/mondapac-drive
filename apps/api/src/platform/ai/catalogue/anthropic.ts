import type { RouteRow } from './route-catalogue';

/**
 * Anthropic's models through Anthropic's own API. Prices are the list prices of the provider's
 * price page (US dollars per million tokens). Changed only by PR with the security tester's
 * review (copied from the marketplace catalogue, 2026-12-16).
 *
 * `region` is null: Anthropic's API processes requests globally (`inference_geo` "global" by
 * default; "us" only pins the United States, at 1.1x), never in Australia. A row runs in a Market
 * only when an admin allows the `anthropic-api` route outside the Market's regions (owner decision
 * 2026-12-17: allowed in AU). `dataTerms` is null until the no-retention and no-training check of
 * the organisation's contract (zero data retention) is recorded; until then no row is usable.
 */
export const ANTHROPIC_API_ROUTES: readonly RouteRow[] = [
  {
    id: 'anthropic-api/claude-haiku-5-5',
    provider: 'anthropic',
    route: 'anthropic-api',
    family: 'claude-haiku-5-5',
    model: 'claude-haiku-5-5',
    region: null,
    location: 'Global (mostly United States)',
    dataTerms: null,
    inputUsdPerMTok: 0.1,
    outputUsdPerMTok: 0.5,
    retiresOn: null,
  },
  {
    id: 'anthropic-api/claude-sonnet-5-5',
    provider: 'anthropic',
    route: 'anthropic-api',
    family: 'claude-sonnet-5-5',
    model: 'claude-sonnet-5-5',
    region: null,
    location: 'Global (mostly United States)',
    dataTerms: null,
    inputUsdPerMTok: 2,
    outputUsdPerMTok: 10,
    retiresOn: null,
  },
];
