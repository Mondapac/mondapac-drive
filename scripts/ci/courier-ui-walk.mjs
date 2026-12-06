// The courier app's UI walk on an Android emulator or device (handoff 51; replaces the lost
// "ui-walk" check). Installs the demo APK, then walks sign-in -> earnings -> go online -> accept
// an offer, with a screenshot of each screen. The demo build runs on sample data and talks to no
// server, so the walk needs nothing but the APK and a device.
//
//   node scripts/ci/courier-ui-walk.mjs [--apk <file>] [--package <id>] [--out <dir>]
//   pnpm ui-walk:courier --apk courier-demo.apk
//
// Needs `adb` on PATH and one running emulator or device (ANDROID_SERIAL picks one of several).
// Runs locally or in the courier build workflow (tags and manual runs): never on pull requests.
//
// Controls are found by their accessibility label (Android content-desc), which the app sets on
// every Button, TextField and SlideToConfirm; the labels are read from the English strings, so a
// copy change does not break the walk. The device language must be English. Fails with a
// screenshot, the screen's view tree and the log in the output folder.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '../..');
const en = JSON.parse(readFileSync(path.join(root, 'apps/courier/src/i18n/en.json'), 'utf8'));

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
}
const apk = option('apk');
const pkg = option('package', 'com.mondapac.drive.courier.demo');
const out = path.resolve(option('out', 'ui-walk'));
mkdirSync(out, { recursive: true });

function adb(...args) {
  return execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function decode(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The current screen's views: text, content-desc and centre of each node. */
function dump() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui-walk.xml');
  const xml = adb('exec-out', 'cat', '/sdcard/ui-walk.xml');
  const nodes = [...xml.matchAll(/<node\b([^>]*)>/g)].map(([, attrs]) => {
    const attr = (name) => decode(new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? '');
    const [x1, y1, x2, y2] = (attr('bounds').match(/\d+/g) ?? [0, 0, 0, 0]).map(Number);
    return {
      text: attr('text'),
      desc: attr('content-desc'),
      id: attr('resource-id'),
      enabled: attr('enabled') !== 'false',
      x1,
      y1,
      x2,
      y2,
      cx: Math.round((x1 + x2) / 2),
      cy: Math.round((y1 + y2) / 2),
    };
  });
  return { xml, nodes };
}

/** A node whose accessibility label or text is `label` (exactly). */
function find(nodes, label) {
  return (
    nodes.find((n) => n.desc === label && n.enabled) ??
    nodes.find((n) => n.text === label && n.enabled)
  );
}

let lastXml = '';
/** Waits for the first of `labels` on screen; returns the label and its node. */
async function waitFor(labels, { timeoutMs = 30_000, what } = {}) {
  const wanted = Array.isArray(labels) ? labels : [labels];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { xml, nodes } = dump();
    lastXml = xml;
    // An Android permission dialog the pre-grants did not cover: allow while in use.
    const allow = nodes.find((n) =>
      /permission_allow_(foreground_only_)?button$|permission_allow_one_time_button$/.test(n.id),
    );
    if (allow && !wanted.some((label) => find(nodes, label))) {
      adb('shell', 'input', 'tap', String(allow.cx), String(allow.cy));
    } else {
      for (const label of wanted) {
        const node = find(nodes, label);
        if (node) return { label, node };
      }
    }
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${what ?? wanted.map((l) => `"${l}"`).join(' or ')}`);
}

function tap(node) {
  adb('shell', 'input', 'tap', String(node.cx), String(node.cy));
}

function type(value) {
  adb('shell', 'input', 'text', value.replace(/ /g, '%s'));
}

let shot = 0;
function screenshot(name) {
  shot += 1;
  const file = path.join(out, `${String(shot).padStart(2, '0')}-${name}.png`);
  writeFileSync(
    file,
    execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }),
  );
  console.log(`  screenshot ${path.relative(process.cwd(), file)}`);
}

async function main() {
  if (apk) {
    console.log(`Installing ${apk}`);
    adb('install', '-r', '-g', apk);
  }
  // A fresh start each walk; `pm clear` also drops runtime grants, so grant after it. Location
  // (to go online) and notifications (Android 13+) are allowed up front so no system dialog sits
  // over the walk; one that still shows is allowed by waitFor.
  adb('shell', 'pm', 'clear', pkg);
  for (const permission of [
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.POST_NOTIFICATIONS',
  ]) {
    try {
      adb('shell', 'pm', 'grant', pkg, permission);
    } catch {
      console.log(`  (could not grant ${permission})`);
    }
  }
  adb('logcat', '-c');
  adb('shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1');

  console.log('1. Sign in');
  const email = await waitFor(en.signIn.email, { timeoutMs: 60_000, what: 'the sign-in screen' });
  tap(email.node);
  type('courier@demo.test');
  const password = await waitFor(en.signIn.password);
  tap(password.node);
  type('demo-password');
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); // closes the keyboard
  screenshot('sign-in');
  tap((await waitFor(en.signIn.submit)).node);

  // The location screen shows when the app has not been allowed yet.
  const home = await waitFor([en.home.goOnline, en.permissions.location.continue], {
    what: 'the home screen',
  });
  if (home.label === en.permissions.location.continue) {
    tap(home.node);
    await waitFor(en.home.goOnline, { what: 'the home screen after the location screen' });
  }
  screenshot('home-offline');

  console.log('2. Earnings');
  tap((await waitFor(en.home.earnings)).node);
  await waitFor([en.earnings.balance, en.earnings.refresh, en.earnings.none], {
    what: 'the earnings screen',
  });
  await sleep(1000);
  screenshot('earnings');
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');

  console.log('3. Go online');
  tap((await waitFor(en.home.goOnline, { what: 'the home screen after earnings' })).node);
  await waitFor([en.home.goOffline, en.offer.title], { what: 'the online state' });
  screenshot('online');

  console.log('4. Accept an offer');
  const offer = await waitFor(en.offer.accept, { timeoutMs: 60_000, what: 'a delivery offer' });
  screenshot('offer');
  const { node } = offer;
  // SlideToConfirm: drag the handle from the left end to the right end.
  adb(
    'shell',
    'input',
    'swipe',
    String(node.x1 + 24),
    String(node.cy),
    String(node.x2 - 8),
    String(node.cy),
    '900',
  );
  await waitFor([en.job.arrivedAtPickup, en.home.activeJob, en.job.title], {
    what: 'the accepted delivery',
  });
  await sleep(1000);
  screenshot('accepted');
  console.log(`UI walk passed: ${shot} screenshots in ${out}`);
}

main().catch((error) => {
  console.error(`::error::Courier UI walk failed: ${error.message}`);
  try {
    writeFileSync(path.join(out, 'failure.xml'), lastXml);
    writeFileSync(
      path.join(out, 'failure.png'),
      execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }),
    );
    writeFileSync(path.join(out, 'logcat.txt'), adb('logcat', '-d'));
  } catch (cause) {
    console.error(`Could not save the failure evidence: ${cause.message}`);
  }
  process.exit(1);
});
