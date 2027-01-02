// The operations panel's page walk (handoff 61). Signs in as the dev seed's admin, opens every
// page in the nav, every tab those pages link to and one detail page of each kind, and fails on an
// error page, a console error, an uncaught exception or a 5xx answer. A screenshot of each page
// and a report go to the output folder.
//
//   pnpm walk:panel [--base http://admin.localhost:3002] [--market AU] [--out panel-walk]
//
// Needs a running API with `pnpm dev:seed --market <M>` done (credentials in .dev/seed/<M>.json)
// and the panel serving <base>. The walk opens ~40 pages from one address in about a minute:
// start the API with DEV_DEFAULT_PER_MINUTE=1000 in scripts/dev-config.mjs's environment, or
// ZZ's limit of 60 a minute answers 429 part way. Runs locally always, and in CI only when apps/panel/** or
// packages/ui/** changed (scripts/ci/changes.mjs, handoff 60). Uses the `playwright` package and
// its Chromium (`pnpm exec playwright install chromium` once).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { totp } from '../dev-totp.mjs';

const root = path.resolve(import.meta.dirname, '../..');

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
}

// The authenticator code comes from the same helper as `pnpm dev:totp`.
export { totp };

/** The nav's hrefs, read from apps/panel/src/nav.ts so a new nav page is walked without an edit. */
export function navHrefs(source) {
  return [...source.matchAll(/href:\s*'([^']+)'/g)].map((match) => match[1]);
}

/** Pages no nav entry links to, opened as well. */
export const EXTRA_PAGES = [
  '/fleet',
  '/account/profile',
  '/account/sessions',
  '/account/security',
  '/team',
  '/?range=7d',
  '/roles',
  '/roles/new',
  // Package 67: sellers (a seller's page is reached from the list) and settlement statements.
  '/sellers',
  '/billing',
  '/reports?range=30d',
  // Package 92: incident rates and Settings > Incidents (the list is in the nav).
  '/incidents/report?days=30',
  '/settings/incidents',
  // Package 108: the Reports group's pages come from reports/pages.ts, not a literal href.
  '/reports/deliveries?range=30d',
  '/reports/service?range=30d',
  '/reports/dispatch?range=30d',
  '/reports/couriers?range=30d',
  '/reports/areas?range=30d',
  '/reports/sellers?range=30d',
  '/reports/money?range=30d',
  // Package 99: fraud review tabs and its settings page.
  '/integrity?tab=decided',
  '/integrity?tab=tuning',
  '/settings/integrity',
  // Package 90: the second queue and the calls and chat settings.
  '/communications?tab=relays',
  '/settings/communications',
  // Package 91: courier safety (an alert's page is reached from the list) and its settings.
  '/safety?tab=reports',
  '/safety?tab=zones',
  '/settings/safety',
];

/**
 * The kind of a page: its path with id-like parts as `:id`, and its query names. One page of each
 * kind is walked ("/deliveries/:id", "/deliveries?show").
 */
export function pageKind(href) {
  const url = new URL(href, 'http://panel.invalid');
  const parts = url.pathname
    .split('/')
    .map((part) => (/^[0-9a-f-]{20,}$/i.test(part) || /^\d+$/.test(part) ? ':id' : part));
  const names = [...new Set(url.searchParams.keys())].filter((name) => name !== 'after').sort();
  const query = url.searchParams.has('show')
    ? `show=${url.searchParams.get('show')}`
    : names.join('&');
  return `${parts.join('/')}${query === '' ? '' : `?${query}`}`;
}

/** A link the walk follows from a page: same origin, a page (not a file, an API or sign-out). */
export function walkable(href) {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  const url = new URL(href, 'http://panel.invalid');
  if (/^\/(api|session-ended|sign-in|agent|map-data|maplibre|_next)(\/|$)/.test(url.pathname)) {
    return false;
  }
  if (/\/(download|file|document)s?(\/|$)/.test(url.pathname)) return false;
  if (/\.[a-z0-9]{2,4}$/i.test(url.pathname)) return false;
  // The next page of a list is the same kind of page.
  return !url.searchParams.has('after');
}

/** Problems on a page that fail the walk. */
const ERROR_TEXT = [
  /This page could not be shown/i,
  /Application error/i,
  /Unhandled Runtime Error/i,
  // The panel's own error states (identity.error.unknown, a refused or throttled API read).
  /Something went wrong on our side/i,
];

async function main() {
  const base = option('base', 'http://admin.localhost:3002').replace(/\/$/, '');
  const market = option('market', 'AU');
  const out = path.resolve(option('out', 'panel-walk'));
  mkdirSync(out, { recursive: true });
  const seed = JSON.parse(readFileSync(path.join(root, '.dev/seed', `${market}.json`), 'utf8'));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const report = [];
  let current = null;
  const problem = (text) => current?.problems.push(text);
  page.on('console', (message) => {
    if (message.type() === 'error') problem(`console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => problem(`uncaught: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 500 && response.url().startsWith(base)) {
      problem(`${response.status()} ${new URL(response.url()).pathname}`);
    }
  });

  // Sign in: email and password, then the authenticator code from the seed's TOTP secret.
  await page.goto(`${base}/sign-in`);
  await page.locator('input[name="email"]').fill(seed.admin.email);
  await page.locator('input[name="password"]').fill(seed.admin.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: /6-digit code/i }).waitFor({ timeout: 15_000 });
  // A code is accepted once: the seed may have used this step's code moments ago, and a code near
  // the end of its 30 s step may expire on the way. So a refused code waits for the next step.
  let signedIn = false;
  for (let attempt = 0; attempt < 3 && !signedIn; attempt += 1) {
    const intoStep = Date.now() % 30_000;
    if (attempt > 0 || intoStep > 25_000) await page.waitForTimeout(30_500 - intoStep);
    const boxes = page.locator('input');
    for (let box = (await boxes.count()) - 1; box >= 0; box -= 1) await boxes.nth(box).fill('');
    await boxes.first().focus();
    await page.keyboard.type(totp(seed.admin.totpSecret));
    signedIn = await page
      .waitForURL((url) => !url.pathname.startsWith('/sign-in'), { timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
  }
  if (!signedIn) {
    await page.screenshot({ path: path.join(out, 'sign-in-failed.png'), fullPage: true });
    throw new Error(
      `sign-in did not finish: ${(await page.locator('body').innerText()).slice(0, 500)}`,
    );
  }

  const queue = [
    ...navHrefs(readFileSync(path.join(root, 'apps/panel/src/nav.ts'), 'utf8')),
    ...EXTRA_PAGES,
  ].map((href) => ({ href, depth: 0 }));
  const seen = new Set();
  while (queue.length > 0) {
    const { href, depth } = queue.shift();
    const kind = pageKind(href);
    if (seen.has(kind)) continue;
    seen.add(kind);
    current = { href, kind, problems: [] };
    report.push(current);
    const response = await page.goto(`${base}${href}`, { waitUntil: 'load' });
    // Let client components mount (and the live map load its style) before reading the page.
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    current.status = response?.status() ?? 0;
    if (current.status >= 400) problem(`HTTP ${current.status}`);
    const finalPath = new URL(page.url()).pathname;
    if (finalPath.startsWith('/sign-in') || finalPath.startsWith('/session-ended')) {
      problem(`signed out at ${finalPath}`);
    }
    const text = await page.locator('body').innerText();
    for (const pattern of ERROR_TEXT)
      if (pattern.test(text)) problem(`error page: ${pattern.source}`);
    if ((await page.locator('h1').count()) === 0) problem('no page heading (h1)');
    const file = `${String(report.length).padStart(2, '0')}-${kind.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home'}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: true });
    current.screenshot = file;
    if (depth >= 2) continue;
    const links = await page
      .locator('main a[href]')
      .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href') ?? ''));
    for (const link of links) {
      if (walkable(link) && !seen.has(pageKind(link))) queue.push({ href: link, depth: depth + 1 });
    }
  }
  await browser.close();

  writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const failed = report.filter((entry) => entry.problems.length > 0);
  for (const entry of report) {
    console.log(`${entry.problems.length === 0 ? 'ok  ' : 'FAIL'} ${entry.status} ${entry.href}`);
    for (const text of entry.problems) console.log(`       ${text}`);
  }
  console.log(`walk:panel: ${report.length} pages, ${failed.length} failed; screenshots in ${out}`);
  if (failed.length > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((error) => {
    console.error(`walk:panel: ${error.stack ?? error.message}`);
    process.exit(1);
  });
}
