// node --test scripts/ci/*.test.mjs: the dev seed's authenticator-code helper (`pnpm dev:totp`).
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseArgs, readAdmin, secondsLeft, totp } from '../dev-totp.mjs';

const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('makes the RFC 6238 SHA-1 test codes', () => {
  assert.equal(totp(RFC_SECRET, 59_000), '287082');
  assert.equal(totp(RFC_SECRET, 1_111_111_109_000), '081804');
  assert.equal(totp(RFC_SECRET, 2_000_000_000_000), '279037');
});

test('takes lower case, spaces and padding in the secret', () => {
  assert.equal(totp('gezd gnbv gy3t qojq gezd gnbv gy3t qojq==', 59_000), '287082');
  assert.throws(() => totp('NOT-BASE32!', 0), /not base32/);
});

test('counts the seconds the code has left', () => {
  assert.equal(secondsLeft(0), 30);
  assert.equal(secondsLeft(29_001), 1);
  assert.equal(secondsLeft(45_000), 15);
});

test('reads the market and switches, AU by default', () => {
  assert.deepEqual(parseArgs([]), { market: 'AU', watch: false, copy: false, file: undefined });
  assert.equal(parseArgs(['--market', 'zz']).market, 'ZZ');
  assert.equal(parseArgs(['--watch', '--copy']).watch, true);
  assert.throws(() => parseArgs(['--market', '../x']), /needs a code/);
  assert.throws(() => parseArgs(['--nope']), /Unknown option/);
});

test('reads the admin from a seed file, for AU and ZZ alike', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dev-totp-'));
  for (const market of ['AU', 'ZZ']) {
    const file = path.join(dir, `${market}.json`);
    const admin = { email: `admin@${market}.test`, password: 'pw', totpSecret: RFC_SECRET };
    writeFileSync(file, JSON.stringify({ admin }));
    assert.deepEqual(readAdmin(file), admin);
  }
  writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ admin: {} }));
  assert.throws(() => readAdmin(path.join(dir, 'bad.json')), /no admin.totpSecret/);
  assert.throws(() => readAdmin(path.join(dir, 'none.json')), /is missing/);
});
