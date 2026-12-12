import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { navHrefs, pageKind, totp, walkable } from './panel-walk.mjs';

test('makes the RFC 6238 SHA-1 test codes', () => {
  // RFC 6238 appendix B, secret "12345678901234567890" in base32, last 6 digits.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totp(secret, 59_000), '287082');
  assert.equal(totp(secret, 1_111_111_109_000), '081804');
});

test('reads every nav page from nav.ts', () => {
  const hrefs = navHrefs(
    readFileSync(path.join(import.meta.dirname, '../../apps/panel/src/nav.ts'), 'utf8'),
  );
  assert.ok(hrefs.includes('/'));
  assert.ok(hrefs.includes('/deliveries'));
  assert.ok(hrefs.includes('/live-map'));
});

test('walks one page of each kind', () => {
  assert.equal(pageKind('/deliveries/01a26b5c-2b31-7b94-99f6-ce3e3b435b15'), '/deliveries/:id');
  assert.equal(pageKind('/deliveries?show=attention'), '/deliveries?show=attention');
  assert.notEqual(pageKind('/deliveries?show=attention'), pageKind('/deliveries?show=all'));
  assert.equal(
    pageKind('/fleet/couriers/01a26b5c-2b31-7b94-99f6-ce3e3b435b15'),
    '/fleet/couriers/:id',
  );
  assert.equal(pageKind('/deliveries?merchant=x&status=y'), '/deliveries?merchant&status');
});

test('follows pages only, never a file, sign-out or the next page', () => {
  assert.equal(walkable('/deliveries/abc'), true);
  assert.equal(walkable('https://example.com/'), false);
  assert.equal(walkable('//example.com/'), false);
  assert.equal(walkable('/api/fleet/x'), false);
  assert.equal(walkable('/session-ended'), false);
  assert.equal(walkable('/fleet/couriers/x/documents/y'), false);
  assert.equal(walkable('/deliveries?after=abc'), false);
  assert.equal(walkable('/map-data/AU.pmtiles'), false);
});
