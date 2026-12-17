import { AI_ROUTE_IDS, CHECKED_IN_ROUTES, checkedInCatalogue } from '.';
import { routeRowProblem, type RouteRow } from './route-catalogue';

const base: RouteRow = {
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
};

describe('the route catalogue (package 85)', () => {
  it('loads every checked-in row, on four route kinds, none usable until its terms are recorded', () => {
    const catalogue = checkedInCatalogue();
    expect(new Set(catalogue.rows().map((row) => row.route))).toEqual(
      new Set(['bedrock-mantle', 'anthropic-api', 'openai-api', 'gemini-api']),
    );
    expect(CHECKED_IN_ROUTES.every((row) => row.dataTerms === null)).toBe(true);
    expect(AI_ROUTE_IDS).toContain('openai-api/au/gpt-6-luna');
    expect(catalogue.routesOf('gpt-6-luna').map((row) => row.region)).toEqual(['au', null]);
  });

  it('keeps provider, route and region together', () => {
    expect(routeRowProblem(base)).toBeNull();
    expect(routeRowProblem({ ...base, provider: 'google' })).toMatch(/wrong provider/);
    expect(routeRowProblem({ ...base, region: 'sg', id: 'openai-api/sg/gpt-6-luna' })).toMatch(
      /openai-api region/,
    );
    expect(routeRowProblem({ ...base, id: 'openai-api/gpt-6-luna' })).toMatch(/the id is/);
    expect(
      routeRowProblem({
        ...base,
        provider: 'google',
        route: 'gemini-api',
        id: 'gemini-api/gpt-6-luna',
        region: 'au',
      }),
    ).toMatch(/records no region/);
    expect(
      routeRowProblem({
        ...base,
        provider: 'anthropic',
        route: 'bedrock-mantle',
        model: 'anthropic.x',
        id: 'bedrock-mantle/anthropic.x',
        region: null,
      }),
    ).toMatch(/AWS region/);
    expect(routeRowProblem({ ...base, location: '' })).toMatch(/location/);
  });
});
