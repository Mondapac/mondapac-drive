// Onboards one courier through the real routes, as the dev seed does for its one courier
// (apps/api/src/dev-seed/seed-market.ts): the admin invites, the courier accepts the mailed link,
// signs in, creates the fleet profile, a vehicle and every document the Market asks of it, and
// the admin verifies the documents and approves the courier. Mails go to the dev seed's
// in-process catcher, which the API and worker must use (MAIL_CATCHER_URL).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { requireApi } from './stack.mjs';
import { signInCourier } from './sessions.mjs';

const PDF = new Uint8Array(Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'));
const YEAR_MS = 365 * 24 * 3600 * 1000;

/** The Market's local configuration file (scripts/dev-config.mjs). */
export function marketConfig(marketId) {
  const dir = process.env.MARKET_CONFIG_DIR;
  if (!dir)
    throw new Error('MARKET_CONFIG_DIR is not set: run `export $(node scripts/dev-config.mjs)`');
  return JSON.parse(readFileSync(path.join(dir, `${marketId}.json`), 'utf8'));
}

/** The dev seed's in-process mail catcher. */
export async function startMailCatcher() {
  const { SeedMailCatcher } = requireApi('./dev-seed/mail-catcher.js');
  return SeedMailCatcher.start();
}

/**
 * @param {{ admin: Record<string,string>, adminHttp: import('./http.mjs').DriveHttp,
 *   http: import('./http.mjs').DriveHttp, mail: { linkTokenFor(to: string): Promise<string> },
 *   data: any, email: string, password: string, plate: string }} input
 * Answers the courier's account id, bearer headers and credentials.
 */
export async function onboardCourier(input) {
  const { admin, adminHttp, http, mail, data, email, password } = input;
  const { documentApplies } = requireApi('./dev-seed/seed-market.js');
  const documents = marketConfig(http.marketId).fleet.documents;

  await adminHttp.send('POST', '/identity/admin/couriers/invitations', admin, { email });
  // The newest mailed link; a refusal is retried once on a newer mail, and reported otherwise.
  for (let attempt = 1; ; attempt += 1) {
    const token = await mail.linkTokenFor(email, 60_000);
    try {
      await http.send(
        'POST',
        '/identity/courier/invitations/accept',
        {},
        {
          token,
          displayName: `Load Courier ${input.plate}`,
          password,
        },
      );
      break;
    } catch (error) {
      if (attempt >= 3 || error.code !== 'invitation.rejected') throw error;
      input.onRetry?.(`${email}: invitation.rejected on attempt ${attempt}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  const auth = await signInCourier(http, { email, password });
  const profile = await http.send('POST', '/fleet/courier/me', auth, {
    employmentType: 'contractor',
    serviceAreaCode: data.serviceAreaCode,
    coldChainCapable: true,
  });
  const vehicle = { ...data.vehicle, plate: input.plate };
  const withVehicle = await http.send('POST', '/fleet/courier/me/vehicles', auth, vehicle);
  const vehicleId = withVehicle.body.vehicles[0].id;
  const expiresAt = new Date(Date.now() + YEAR_MS).toISOString();
  for (const rule of documents) {
    if (!documentApplies(rule, vehicle.type)) continue;
    const form = new FormData();
    form.set('type', rule.type);
    if (rule.perVehicle) form.set('vehicleId', vehicleId);
    if (rule.expires) form.set('expiresAt', expiresAt);
    form.set('file', new Blob([PDF], { type: 'application/pdf' }), 'scan.pdf');
    await http.send('POST', '/fleet/courier/me/documents', auth, form);
  }
  const base = `/fleet/admin/couriers/${profile.body.id}`;
  const detail = await adminHttp.send('GET', base, admin);
  for (const document of detail.body.documents) {
    await adminHttp.send(
      'POST',
      `${base}/documents/${document.id}/verify`,
      admin,
      document.expiresAt === null ? {} : { expiresAt: document.expiresAt },
    );
  }
  await adminHttp.send('POST', `${base}/approve`, admin, {
    employmentType: 'contractor',
    coldChainCapable: true,
  });
  await adminHttp.send('PUT', `${base}/tax-registration`, admin, { taxRegistered: true });
  return { auth, email, password, fleetCourierId: profile.body.id };
}
