import type { RouteRow } from './route-catalogue';

/**
 * Anthropic's models through Anthropic's own API. Prices are the list prices of the provider's
 * price page (US dollars per million tokens). Changed only by PR with the security tester's
 * review (copied from the marketplace catalogue, 2026-12-16).
 *
 * `region` is null: this route's processing region is not pinned, so no row is usable in a Market
 * whose data must stay in its region (AU). `dataTerms` is null until the no-retention and
 * no-training check of the contract is recorded. Until then no row is usable (handoff 84 blocker).
 */
export const ANTHROPIC_API_ROUTES: readonly RouteRow[] = [
  {
    id: 'anthropic-api/claude-haiku-5-5',
    provider: 'anthropic',
    route: 'anthropic-api',
    family: 'claude-haiku-5-5',
    model: 'claude-haiku-5-5',
    region: null,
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
    dataTerms: null,
    inputUsdPerMTok: 2,
    outputUsdPerMTok: 10,
    retiresOn: null,
  },
];
