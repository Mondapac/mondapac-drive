// node --test scripts/ci/*.test.mjs (run by CI's `changes` job and `pnpm verify:changed`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindOf, plan, walksPanel } from './changes.mjs';

test('markdown and docs/ are docs, wherever they are', () => {
  assert.equal(kindOf('docs/process/speed-mode.md'), 'docs');
  assert.equal(kindOf('docs/runbooks/diagram.svg'), 'docs');
  assert.equal(kindOf('apps/courier/RELEASE.md'), 'docs');
  assert.equal(kindOf('README.md'), 'docs');
});

test('the courier app and its build workflow are courier', () => {
  assert.equal(kindOf('apps/courier/src/screens/HomeScreen.tsx'), 'courier');
  assert.equal(kindOf('.github/workflows/courier-preview.yml'), 'courier');
});

test('everything else is full, including look-alike paths', () => {
  for (const file of [
    'apps/api/src/main.ts',
    'apps/panel/app/page.tsx',
    'packages/ui/src/index.ts',
    'prisma/schema/fleet.prisma',
    'config/markets/AU.json',
    'pnpm-lock.yaml',
    'package.json',
    '.github/workflows/ci.yml',
    'scripts/ci/changes.mjs',
    'apps/courier-web/index.ts',
  ]) {
    assert.equal(kindOf(file), 'full', file);
  }
});

test('a docs-only change runs nothing', () => {
  const result = plan(['README.md', 'docs/a.md']);
  assert.deepEqual(
    { full: result.full, courier: result.courier, smoke: result.smoke, docsOnly: result.docsOnly },
    { full: false, courier: false, smoke: false, docsOnly: true },
  );
});

test('a courier-only change runs the courier job and the smoke run, not the full verify', () => {
  const result = plan(['apps/courier/src/a.ts', 'apps/courier/README.md']);
  assert.equal(result.full, false);
  assert.equal(result.courier, true);
  assert.equal(result.smoke, true);
});

test('a mixed change runs the full verify, which covers the courier tests', () => {
  const result = plan(['apps/courier/src/a.ts', 'apps/api/src/b.ts']);
  assert.equal(result.full, true);
  assert.equal(result.courier, false);
  assert.equal(result.smoke, true);
});

test('pull requests use one Node version; manual and weekly runs use both', () => {
  assert.deepEqual(
    plan(['apps/api/a.ts']).nodeMatrix.map((n) => n.label),
    ['.nvmrc'],
  );
  assert.deepEqual(
    plan([], { everything: true }).nodeMatrix.map((n) => n.label),
    ['minimum', '.nvmrc'],
  );
  assert.equal(plan([], { everything: true }).full, true);
});

test('the panel page walk runs for the panel, its components and the walk, and on full runs', () => {
  assert.equal(walksPanel('apps/panel/src/nav.ts'), true);
  assert.equal(walksPanel('packages/ui/src/form/button.tsx'), true);
  assert.equal(walksPanel('scripts/ci/panel-walk.mjs'), true);
  assert.equal(walksPanel('apps/panel/README.md'), false);
  assert.equal(walksPanel('apps/api/src/main.ts'), false);
  assert.equal(walksPanel('apps/panel-other/x.ts'), false);
  assert.equal(plan(['apps/api/src/main.ts']).panel, false);
  assert.equal(plan(['apps/panel/app/page.tsx']).panel, true);
  assert.equal(plan(['docs/a.md']).panel, false);
  assert.equal(plan([], { everything: true }).panel, true);
});
