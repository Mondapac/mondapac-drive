// Which checks a change needs (handoff 51). One classifier for CI's `changes` job and for
// `pnpm verify:changed`, so a local run and the pull request agree on what runs.
//
//   docs     Markdown anywhere and everything under docs/: Prettier ignores both and no build,
//            lint or test reads them, so a docs-only change runs no check at all.
//   courier  apps/courier/** (and the courier build workflow): the courier lint, typecheck and
//            tests, plus the courier smoke run against a real API.
//   full     anything else (API, panel, packages, prisma, config, scripts, root files, the other
//            workflows): the whole `pnpm verify` and the boots, as before.
//   panel    (on top of full) apps/panel/**, packages/ui/** or the walk itself: the panel page
//            walk against a seeded API (handoff 60/61). Not on other full changes: it costs a
//            panel build and a browser.
//
// CLI (CI): node scripts/ci/changes.mjs --event <name> [--base <sha>] [--head <sha>]
// prints the plan and, under GitHub Actions, writes it to $GITHUB_OUTPUT.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The exact minimum of `engines` in package.json (CI tested it as a literal before).
const MINIMUM_NODE = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '../../package.json'), 'utf8'),
).engines.node.replace(/^>=\s*/, '');

const COURIER_ONLY = ['apps/courier/', '.github/workflows/courier-preview.yml'];
const PANEL_WALK = ['apps/panel/', 'packages/ui/', 'scripts/ci/panel-walk.mjs'];

/** A change the panel page walk must see (Markdown never: it is docs). */
export function walksPanel(file) {
  return kindOf(file) === 'full' && PANEL_WALK.some((prefix) => file.startsWith(prefix));
}

/** @param {string} file a path relative to the repository root, with forward slashes */
export function kindOf(file) {
  if (file.startsWith('docs/') || /\.md$/i.test(file)) return 'docs';
  if (COURIER_ONLY.some((prefix) => file === prefix || file.startsWith(prefix))) return 'courier';
  return 'full';
}

/**
 * @param {readonly string[]} files changed files
 * @param {{ everything?: boolean }} [options] everything: an event that always runs it all
 */
export function plan(files, { everything = false } = {}) {
  const kinds = new Set(files.map(kindOf));
  const full = everything || kinds.has('full');
  const courier = kinds.has('courier');
  return {
    full,
    // The full verify already runs the courier workspace's tests (`pnpm -r test`).
    courier: courier && !full,
    // The smoke run walks the courier app's HTTP adapter against the built API.
    smoke: full || courier,
    // The panel page walk: a manual or weekly run, or a change to the panel or its components.
    panel: everything || files.some(walksPanel),
    docsOnly: !full && !courier,
    // Both Node versions (engines minimum and .nvmrc) only on manual and weekly runs: on pull
    // requests one version, the one developers and the images use.
    nodeMatrix: everything
      ? [
          { label: 'minimum', version: MINIMUM_NODE },
          { label: '.nvmrc', 'version-file': '.nvmrc' },
        ]
      : [{ label: '.nvmrc', 'version-file': '.nvmrc' }],
  };
}

/** Files that differ between two commits (trees only: a shallow clone is enough). */
export function diffFiles(base, head, cwd = process.cwd()) {
  const out = execFileSync('git', ['diff', '--name-only', '--no-renames', base, head], {
    cwd,
    encoding: 'utf8',
  });
  return out.split('\n').filter(Boolean);
}

function arg(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const event = arg('event') ?? 'pull_request';
  const everything = event !== 'pull_request';
  const base = arg('base');
  const files = everything || !base ? [] : diffFiles(base, arg('head') ?? 'HEAD');
  const result = plan(files, { everything: everything || !base });
  console.log(`event ${event}, ${files.length} changed file(s)`);
  for (const file of files) console.log(`  ${kindOf(file).padEnd(7)} ${file}`);
  console.log(JSON.stringify(result, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `full=${result.full}`,
        `courier=${result.courier}`,
        `smoke=${result.smoke}`,
        `panel=${result.panel}`,
        `node_matrix=${JSON.stringify(result.nodeMatrix)}`,
        '',
      ].join('\n'),
    );
  }
}
