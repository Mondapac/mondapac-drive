import type { RouteRow } from './route-catalogue';

/**
 * OpenAI's models through OpenAI's Chat Completions API (package 85). Prices are the list prices
 * in US dollars per million tokens (short prompts), checked 2026-12-17; the reviewer who records
 * `dataTerms` checks them again on the provider's price page. A residency row (`region` `au`) is
 * called at `au.api.openai.com`, processed in Australia, at the list price plus 10 percent (the
 * residency uplift); it needs an organisation approved for data residency. The global rows are
 * processed outside Australia and run in AU only when an admin allows the `openai-api` route
 * outside the Market's regions. `dataTerms` is null until the zero data retention approval and
 * the no-training terms of the organisation are recorded; until then no row is usable.
 */
export const OPENAI_ROUTES: readonly RouteRow[] = [
  {
    id: 'openai-api/au/gpt-6-luna',
    provider: 'openai',
    route: 'openai-api',
    family: 'gpt-6-luna',
    model: 'gpt-6-luna',
    region: 'au',
    location: 'Australia',
    dataTerms: null,
    inputUsdPerMTok: 0.11,
    outputUsdPerMTok: 0.55,
    retiresOn: null,
  },
  {
    id: 'openai-api/gpt-6-luna',
    provider: 'openai',
    route: 'openai-api',
    family: 'gpt-6-luna',
    model: 'gpt-6-luna',
    region: null,
    location: 'Global (mostly United States)',
    dataTerms: null,
    inputUsdPerMTok: 0.1,
    outputUsdPerMTok: 0.5,
    retiresOn: null,
  },
  {
    id: 'openai-api/gpt-6.2-sol',
    provider: 'openai',
    route: 'openai-api',
    family: 'gpt-6.2-sol',
    model: 'gpt-6.2-sol',
    region: null,
    location: 'Global (mostly United States)',
    dataTerms: null,
    inputUsdPerMTok: 2,
    outputUsdPerMTok: 10,
    retiresOn: null,
  },
];
