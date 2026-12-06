// Sign-ins as the panel and the courier app make them, for the end-to-end and load scripts.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DriveRequestError } from './http.mjs';
import { requireApi } from './stack.mjs';

/** The admin panel's origin in the local Market configuration (scripts/dev-config.mjs). */
function adminOrigin(marketId) {
  const dir = process.env.MARKET_CONFIG_DIR;
  if (!dir)
    throw new Error('MARKET_CONFIG_DIR is not set: run `export $(node scripts/dev-config.mjs)`');
  const market = JSON.parse(readFileSync(path.join(dir, `${marketId}.json`), 'utf8'));
  return new URL(Object.values(market.identity.links.targets.admin)[0]).origin;
}

/**
 * The seeded admin: password, then an authenticator code (this step's, the next step's, then
 * the seed's recovery codes, since identity refuses a code used once). Answers the headers of
 * the signed-in panel: cookie, CSRF token, origin.
 */
export async function signInAdmin(http, seed) {
  const { totpCode } = requireApi('./dev-seed/totp.js');
  const panel = { origin: adminOrigin(http.marketId), 'sec-fetch-site': 'same-origin' };
  const recovery = [...(seed.admin.recoveryCodes ?? [])];
  const codes = [
    () => totpCode(seed.admin.totpSecret, Date.now()),
    () => totpCode(seed.admin.totpSecret, Date.now() + 30_000),
    ...recovery.map((code) => () => code),
  ];
  for (const code of codes) {
    const step = await http.send('POST', '/identity/admin/sign-in', panel, {
      email: seed.admin.email,
      password: seed.admin.password,
    });
    if (step.body.code !== 'second-factor-required') throw new Error(`sign-in: ${step.body.code}`);
    try {
      const signedIn = await http.send('POST', '/identity/admin/second-factor', panel, {
        challengeToken: step.body.challengeToken,
        code: code(),
      });
      const cookie = signedIn.headers.getSetCookie().find((line) => line.includes('session-admin'));
      if (cookie === undefined) throw new Error('second-factor: no session cookie');
      return { ...panel, cookie: cookie.split(';')[0], 'x-csrf-token': signedIn.body.csrfToken };
    } catch (error) {
      if (!(error instanceof DriveRequestError) || error.status !== 400) throw error;
    }
  }
  throw new Error('second-factor: every code was refused');
}

/** A courier's bearer session, as the courier app holds it. */
export async function signInCourier(http, courier) {
  const session = await http.send(
    'POST',
    '/identity/courier/sign-in',
    {},
    {
      email: courier.email,
      password: courier.password,
    },
  );
  return { authorization: `Bearer ${session.body.token}` };
}
