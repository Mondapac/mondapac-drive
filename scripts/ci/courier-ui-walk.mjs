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
// Controls are found by test ID (Android resource-id; list in apps/courier/README.md, "UI test
// ids") and, for builds older than those IDs, by accessibility label (content-desc) read from the
// English strings. The device language must be English. Fails with a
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
      checked: attr('checked') === 'true',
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

/**
 * A control by its test ID (Android resource-id, package 55's "UI test ids" in
 * apps/courier/README.md) or, for builds older than those IDs, its accessibility label or text.
 * @param {{ id?: string, label?: string }} target
 */
function find(nodes, { id, label }) {
  const usable = nodes.filter((n) => n.enabled);
  return (
    (id && usable.find((n) => n.id === id || n.id.endsWith(`:id/${id}`))) ||
    (label && (usable.find((n) => n.desc === label) ?? usable.find((n) => n.text === label))) ||
    undefined
  );
}

const SYSTEM_ALLOW =
  /permission_allow_(foreground_only_)?button$|permission_allow_button$|permission_allow_one_time_button$/;

/**
 * Screens that may stand between two steps, handled wherever they show: the Android permission
 * prompt (notifications after sign-in on 13+, location if a grant was missed), the app's own
 * location screens, and Android's "Allow all the time" settings page. Returns true if it acted.
 */
function clearInterruption(nodes) {
  const allowAlways = nodes.find((n) => /allow_always_radio_button$/.test(n.id));
  if (allowAlways) {
    if (allowAlways.checked) adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    else tap(allowAlways);
    return true;
  }
  const blocker =
    nodes.find((n) => SYSTEM_ALLOW.test(n.id)) ??
    find(nodes, { id: 'location-agree' }) ??
    find(nodes, { id: 'location-background-continue' }) ??
    find(nodes, { label: en.permissions.location.continue });
  if (blocker) {
    tap(blocker);
    return true;
  }
  return false;
}

let lastXml = '';
/** Waits for the first of `targets` on screen and returns it with its node. */
async function waitFor(targets, { timeoutMs = 30_000, what } = {}) {
  const wanted = Array.isArray(targets) ? targets : [targets];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { xml, nodes } = dump();
    lastXml = xml;
    for (const target of wanted) {
      const node = find(nodes, target);
      if (node) return { target, node };
    }
    clearInterruption(nodes);
    await sleep(1000);
  }
  const names = wanted.map((t) => t.id ?? `"${t.label}"`).join(' or ');
  throw new Error(`Timed out waiting for ${what ?? names}`);
}

function tap(node) {
  adb('shell', 'input', 'tap', String(node.cx), String(node.cy));
}

/** Whether the on-screen keyboard is up (a BACK then closes it rather than leaving the app). */
function keyboardShown() {
  return /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
}

/**
 * Types into a field: taps it, waits for the keyboard to take focus (typing straight after the
 * tap lost or misplaced characters on the emulator), types, then closes the keyboard so that it
 * covers nothing the next step taps. The field's own node is read again each time, since an open
 * keyboard moves the layout.
 */
async function fill(target, value) {
  tap((await waitFor(target)).node);
  for (let i = 0; i < 10 && !keyboardShown(); i += 1) await sleep(300);
  await sleep(300);
  type(value);
  await sleep(500);
  if (keyboardShown()) adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await sleep(500);
}

/**
 * Drags like a finger: down, small moves with pauses, up. `input swipe` moves too fast for a
 * PanResponder slider, which then never sees most of the travel.
 */
/** True when a node's bounds are a full square (the slider knob), i.e. not clipped. */
function wholeSquare(node) {
  const w = node.x2 - node.x1;
  const h = node.y2 - node.y1;
  return w > 0 && h > 0 && Math.abs(w - h) <= 4;
}

async function drag(fromX, y, toX) {
  adb('shell', 'input', 'swipe', String(fromX), String(y), String(toX), String(y), '1500');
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
    'android.permission.ACCESS_BACKGROUND_LOCATION',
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

  const ID = {
    email: { id: 'sign-in-email', label: en.signIn.email },
    password: { id: 'sign-in-password', label: en.signIn.password },
    submit: { id: 'sign-in-submit', label: en.signIn.submit },
    goOnline: { id: 'home-go-online', label: en.home.goOnline },
    goOffline: { id: 'home-go-offline', label: en.home.goOffline },
    earnings: { id: 'home-earnings', label: en.home.earnings },
    earningsScreen: { id: 'earnings-screen', label: en.earnings.refresh },
    earningsBack: { id: 'earnings-back' },
    offerTitle: { label: en.offer.title },
    accept: { id: 'offer-accept', label: en.offer.accept },
    acceptKnob: { id: 'offer-accept-knob' },
    job: { id: 'job-screen', label: en.job.arrivedAtPickup },
    activeJob: { id: 'home-active-job', label: en.home.activeJob },
  };

  console.log('1. Sign in');
  await waitFor(ID.email, { timeoutMs: 60_000, what: 'the sign-in screen' });
  await fill(ID.email, 'courier@demo.test');
  await fill(ID.password, 'demo-password');
  screenshot('sign-in');
  // Enabled only once both fields hold valid input: proof the typing landed.
  tap((await waitFor(ID.submit, { what: 'an enabled sign-in button' })).node);

  // Notification and location prompts are cleared by waitFor on the way home. From package 55
  // on, home may go online by itself once location is allowed.
  await waitFor([ID.goOnline, ID.goOffline], { timeoutMs: 90_000, what: 'the home screen' });
  screenshot('home');

  console.log('2. Earnings');
  tap((await waitFor(ID.earnings)).node);
  await waitFor([ID.earningsScreen, { label: en.earnings.balance }, { label: en.earnings.none }], {
    what: 'the earnings screen',
  });
  await sleep(1000);
  screenshot('earnings');
  const { nodes: onEarnings } = dump();
  const back = find(onEarnings, ID.earningsBack);
  if (back) tap(back);
  else adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');

  console.log('3. Go online');
  const state = await waitFor([ID.goOnline, ID.goOffline, ID.accept], {
    timeoutMs: 60_000,
    what: 'the home screen after earnings',
  });
  if (state.target === ID.goOnline) tap(state.node);
  await waitFor([ID.goOffline, ID.offerTitle, ID.accept], { what: 'the online state' });
  screenshot('online');

  console.log('4. Accept an offer');
  const offer = await waitFor(ID.accept, { timeoutMs: 60_000, what: 'a delivery offer' });
  screenshot('offer');
  // On a small screen the slider can sit below the fold, where uiautomator reports clipped
  // bounds and a drag would land on whatever is drawn there. Scroll until the knob shows whole.
  let onOffer = dump().nodes;
  let knob = find(onOffer, ID.acceptKnob);
  for (let i = 0; i < 6 && !(knob && wholeSquare(knob)); i += 1) {
    const root = onOffer.find((n) => n.id === 'home-screen') ?? onOffer[0];
    const x = Math.round((root.x1 + root.x2) / 2);
    adb('shell', 'input', 'swipe', String(x), String(Math.round(root.y1 + (root.y2 - root.y1) * 0.7)), String(x), String(Math.round(root.y1 + (root.y2 - root.y1) * 0.3)), '600');
    await sleep(800);
    onOffer = dump().nodes;
    knob = find(onOffer, ID.acceptKnob);
  }
  const track = find(onOffer, ID.accept) ?? offer.node;
  const off = find(onOffer, ID.goOffline);
  console.log(`  before: knob ${JSON.stringify(knob && [knob.x1, knob.y1, knob.x2, knob.y2])} track ${JSON.stringify([track.x1, track.y1, track.x2, track.y2])} offline-btn ${JSON.stringify(off && [off.x1, off.y1, off.x2, off.y2])}`);
  const fromX = knob ? knob.cx : track.x1 + 24;
  const y = knob ? knob.cy : track.cy;
  await drag(fromX, y, track.x2 - 8);
  console.log(`  right after: ${dump().nodes.map((n) => n.id || n.desc || n.text).filter(Boolean).join(' | ').slice(0, 400)}`);
  await sleep(1500);
  screenshot('after-slide');
  console.log(`  knob ${knob ? 'found' : 'not found'}; track ${track.x1}-${track.x2} at ${y}`);
  console.log(`  after slide: ${dump().nodes.map((n) => n.id || n.desc || n.text).filter(Boolean).join(' | ').slice(0, 600)}`);
  await waitFor([ID.job, ID.activeJob, { label: en.job.title }], {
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
