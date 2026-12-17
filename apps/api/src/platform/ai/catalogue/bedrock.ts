import type { RouteRow } from './route-catalogue';

/**
 * The same Anthropic models through Amazon Bedrock in Sydney (`ap-southeast-2`), reached through
 * Bedrock's Messages API endpoint, model ids with the `anthropic.` prefix. Prices are the
 * first-party list price plus 10 percent (a regional endpoint's premium) until the real regional
 * price is recorded: a price below the real one would let a cap be passed. `dataTerms` is null
 * until the AWS terms of the account are checked and recorded; until then no row is usable.
 */
export const BEDROCK_ROUTES: readonly RouteRow[] = [
  {
    id: 'bedrock-mantle/anthropic.claude-haiku-5-5',
    provider: 'anthropic',
    route: 'bedrock-mantle',
    family: 'claude-haiku-5-5',
    model: 'anthropic.claude-haiku-5-5',
    region: 'ap-southeast-2',
    location: 'Sydney, Australia',
    dataTerms: null,
    inputUsdPerMTok: 0.11,
    outputUsdPerMTok: 0.55,
    retiresOn: null,
  },
  {
    id: 'bedrock-mantle/anthropic.claude-sonnet-5-5',
    provider: 'anthropic',
    route: 'bedrock-mantle',
    family: 'claude-sonnet-5-5',
    model: 'anthropic.claude-sonnet-5-5',
    region: 'ap-southeast-2',
    location: 'Sydney, Australia',
    dataTerms: null,
    inputUsdPerMTok: 2.2,
    outputUsdPerMTok: 11,
    retiresOn: null,
  },
];
