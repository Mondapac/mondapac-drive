// `pnpm verify:changed`: the checks of `pnpm verify` for what this branch changed, run locally
// before a push so CI is a confirmation, not a debugger (handoff 50, zero-GitHub-cost rule 1).
//
//   node scripts/ci/verify-changed.mjs [--base <ref>] [--dry-run] [--no-db]
//
// Changed = committed since the merge base with origin/main (or --base), plus staged, unstaged
// and untracked files. Then:
//   1. Prettier and ESLint on the changed files only;
//   2. typecheck and tests of each changed workspace and of the workspaces that depend on it
//      (pnpm's `...<name>` filter); a change outside the workspaces (prisma, config, scripts,
//      root files) means every workspace;
//   3. architecture boundaries when the API, panel, a package or prisma changed;
//   4. database tests and the migration round trip when the API or prisma changed, if
//      DATABASE_URL (and for the round trip MIGRATION_DATABASE_URL) is set; otherwise it says
//      CI runs them. --no-db skips them outright.
// Docs-only changes check nothing, as in CI (scripts/ci/changes.mjs).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { kindOf, walksPanel } from './changes.mjs';

const root = path.join(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const noDb = args.includes('--no-db');
const baseArg = args.includes('--base') ? args[args.indexOf('--base') + 1] : undefined;

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { cwd: root, encoding: 'utf8' }).trim();
}

function mergeBase() {
  for (const ref of baseArg ? [baseArg] : ['origin/main', 'main']) {
    try {
      return git('merge-base', ref, 'HEAD');
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error('No merge base with origin/main or main: pass --base <ref>.');
}

function changedFiles(base) {
  const files = new Set([
    ...git('diff', '--name-only', '--no-renames', base).split('\n'),
    ...git('ls-files', '--others', '--exclude-standard').split('\n'),
  ]);
  files.delete('');
  return [...files].sort();
}

function workspaces() {
  return ['apps', 'packages'].flatMap((dir) =>
    readdirSync(path.join(root, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${dir}/${entry.name}`)
      .filter((ws) => existsSync(path.join(root, ws, 'package.json')))
      .map((ws) => ({
        dir: ws,
        name: JSON.parse(readFileSync(path.join(root, ws, 'package.json'), 'utf8')).name,
      })),
  );
}

const steps = [];
const notes = [];
function step(label, command, commandArgs) {
  steps.push({ label, command, args: commandArgs });
}

const base = mergeBase();
const files = changedFiles(base);
const checked = files.filter((file) => kindOf(file) !== 'docs');
const existing = checked.filter((file) => existsSync(path.join(root, file)));

console.log(`verify:changed against ${base.slice(0, 7)}: ${files.length} changed file(s)`);
if (checked.length === 0) {
  console.log(
    files.length ? 'Docs only: nothing to check (CI runs nothing either).' : 'No changes.',
  );
  process.exit(0);
}

const all = workspaces();
const touched = new Set();
let everything = false;
for (const file of checked) {
  const ws = all.find((w) => file.startsWith(`${w.dir}/`));
  if (ws) touched.add(ws);
  else everything = true;
}
const has = (dir) => everything || [...touched].some((w) => w.dir === dir);
const prismaChanged = checked.some((file) => file.startsWith('prisma/'));
const apiAffected = everything || has('apps/api') || has('packages/shared-kernel');

if (existing.length) {
  step('Prettier (changed files)', 'pnpm', [
    'exec',
    'prettier',
    '--check',
    '--ignore-unknown',
    ...existing,
  ]);
  const lintable = existing.filter((file) => /\.(c|m)?(j|t)sx?$/.test(file));
  if (lintable.length) {
    step('ESLint (changed files)', 'pnpm', ['exec', 'eslint', '--no-warn-ignored', ...lintable]);
  }
}
if (checked.some((file) => file.startsWith('scripts/ci/'))) {
  step('CI script tests', 'node', ['--test', 'scripts/ci/*.test.mjs']);
}
if (apiAffected || prismaChanged) step('Prisma client', 'pnpm', ['db:generate']);

if (everything) {
  notes.push('A change outside the workspaces: every workspace is checked.');
  step('Typecheck (all)', 'pnpm', ['typecheck']);
  step('Tests (all)', 'pnpm', ['test']);
} else {
  const filters = [...touched].flatMap((w) => ['--filter', `...${w.name}`]);
  notes.push(`Workspaces: ${[...touched].map((w) => w.name).join(', ')} and their dependents.`);
  step('Typecheck (affected)', 'pnpm', ['-r', ...filters, '--if-present', 'run', 'typecheck']);
  step('Tests (affected)', 'pnpm', ['-r', ...filters, '--if-present', 'run', 'test']);
}

// The boundary checks read the API, prisma, the panel and the packages; never the courier app.
if (everything || prismaChanged || [...touched].some((w) => w.dir !== 'apps/courier')) {
  step('Architecture boundaries', 'pnpm', ['boundaries']);
}

if (apiAffected || prismaChanged) {
  if (noDb) {
    notes.push('--no-db: database tests and the migration round trip are left to CI.');
  } else if (!process.env.DATABASE_URL) {
    notes.push(
      'DATABASE_URL is not set: database tests and the migration round trip are left to CI. ' +
        'Start `docker compose up -d` and export DATABASE_URL and MIGRATION_DATABASE_URL to run them.',
    );
  } else {
    step('Database tests', 'pnpm', ['test:db']);
    if (prismaChanged) {
      if (process.env.MIGRATION_DATABASE_URL) {
        step('Migration round trip', 'pnpm', ['db:check-reversible']);
      } else {
        notes.push('MIGRATION_DATABASE_URL is not set: the migration round trip is left to CI.');
      }
    }
  }
}

if (everything || files.some(walksPanel)) {
  notes.push(
    'The panel or packages/ui changed: run `pnpm walk:panel` against a running, seeded panel ' +
      '(CI runs it on this pull request).',
  );
}

for (const note of notes) console.log(`note: ${note}`);
for (const { label, command, args: commandArgs } of steps) {
  const shown = `${command} ${commandArgs.join(' ')}`;
  console.log(`\n== ${label}\n$ ${shown.length > 200 ? `${shown.slice(0, 200)}…` : shown}`);
  if (dryRun) continue;
  const run = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit' });
  if (run.status !== 0) {
    console.error(`\nverify:changed failed at: ${label}`);
    process.exit(run.status ?? 1);
  }
}
console.log(dryRun ? '\nDry run: nothing was run.' : '\nverify:changed passed.');
