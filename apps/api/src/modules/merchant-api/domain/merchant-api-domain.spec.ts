import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  canonicalJson,
  decide,
  fingerprintInput,
  isIdempotencyKey,
  isReplayable,
  type IdempotencyRecord,
} from './idempotency';
import { checkProfile, effectiveLimit } from './key-profile';
import { problemOf, PROBLEM_TYPE_BASE } from './problem';
import { API_SCOPES, holdsScope, normaliseScopes } from './scopes';
import { webhookHostAllowed } from './settings';

const NOW = Temporal.Instant.from('2027-01-01T00:00:00Z');

function record(over: Partial<IdempotencyRecord> = {}): IdempotencyRecord {
  return {
    merchantId: 'm1',
    key: 'k1',
    fingerprint: 'f1',
    createdAt: NOW.subtract({ minutes: 1 }),
    expiresAt: NOW.add({ hours: 1 }),
    ...over,
  };
}

describe('idempotency keys', () => {
  it('accepts 1 to 255 visible ASCII characters only', () => {
    expect(isIdempotencyKey('0b1e4a64-1b8f-4c8f-9f69-36f1b1b8c0a1')).toBe(true);
    expect(isIdempotencyKey('')).toBe(false);
    expect(isIdempotencyKey('a b')).toBe(false);
    expect(isIdempotencyKey('x'.repeat(256))).toBe(false);
    expect(isIdempotencyKey('ключ')).toBe(false);
    expect(isIdempotencyKey(42)).toBe(false);
  });

  it('runs a new or expired key, replays a finished one, refuses a reuse or a running one', () => {
    expect(decide(undefined, 'f1', NOW)).toEqual({ kind: 'run' });
    expect(decide(record({ expiresAt: NOW }), 'f2', NOW)).toEqual({ kind: 'run' });
    expect(decide(record(), 'f2', NOW)).toEqual({ kind: 'reused' });
    expect(decide(record(), 'f1', NOW)).toEqual({ kind: 'in-progress' });
    const answer = { status: 201, body: { id: 'd1' } };
    expect(decide(record({ answer }), 'f1', NOW)).toEqual({ kind: 'replay', answer });
  });

  it('keeps successes and stable client errors, never a 5xx, 409 or 429', () => {
    expect([200, 201, 400, 404, 422].every(isReplayable)).toBe(true);
    expect([409, 429, 500, 503].some(isReplayable)).toBe(false);
  });

  it('fingerprints bodies that differ only in key order the same', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
    expect(fingerprintInput('post', '/v1/deliveries', { b: 1, a: 2 })).toBe(
      fingerprintInput('POST', '/v1/deliveries', { a: 2, b: 1 }),
    );
    expect(fingerprintInput('POST', '/v1/deliveries', { a: 1 })).not.toBe(
      fingerprintInput('POST', '/v1/deliveries/x/cancel', { a: 1 }),
    );
  });
});

describe('key profiles and scopes', () => {
  it('needs one known scope and a limit within the Market highest', () => {
    expect(checkProfile({ scopes: ['quotes:write'], requestsPerMinute: null }, 100)).toEqual([]);
    expect(checkProfile({ scopes: [], requestsPerMinute: null }, 100)).toEqual([
      { path: 'scopes', code: 'empty' },
    ]);
    expect(checkProfile({ scopes: ['admin:all'], requestsPerMinute: 0 }, 100)).toEqual([
      { path: 'scopes', code: 'unknown' },
      { path: 'requestsPerMinute', code: 'range' },
    ]);
    expect(checkProfile({ scopes: ['deliveries:read'], requestsPerMinute: 101 }, 100)).toEqual([
      { path: 'requestsPerMinute', code: 'range' },
    ]);
  });

  it('runs a key at its own limit capped by the Market highest, or the default', () => {
    const settings = { defaultRequestsPerMinute: 60, maxRequestsPerMinute: 600 };
    expect(effectiveLimit(null, settings)).toBe(60);
    expect(effectiveLimit(120, settings)).toBe(120);
    expect(effectiveLimit(5000, settings)).toBe(600);
  });

  it('stores scopes in catalogue order, and a write scope does not imply its read scope', () => {
    expect(normaliseScopes(['webhooks:write', 'quotes:write'])).toEqual([
      'quotes:write',
      'webhooks:write',
    ]);
    expect(holdsScope(['deliveries:write'], 'deliveries:read')).toBe(false);
    expect(holdsScope(API_SCOPES, 'webhooks:read')).toBe(true);
  });
});

describe('problem details', () => {
  it('names a stable type per code and leaves out empty extras', () => {
    expect(problemOf(429, 'api.rate-limited')).toEqual({
      type: `${PROBLEM_TYPE_BASE}api.rate-limited`,
      title: 'Too many requests',
      status: 429,
      code: 'api.rate-limited',
    });
    expect(problemOf(422, 'area.not-served', { errors: [] }).title).toBe(
      'The request breaks a rule',
    );
    expect(
      problemOf(400, 'validation.failed', { errors: [{ path: 'parcel', code: 'invalid_type' }] })
        .errors,
    ).toHaveLength(1);
  });
});

describe('webhook hosts', () => {
  it('allows any host with an empty list, else the host or its sub-domains only', () => {
    expect(webhookHostAllowed('hooks.shop.example', [])).toBe(true);
    expect(webhookHostAllowed('Hooks.Shop.Example.', ['shop.example'])).toBe(true);
    expect(webhookHostAllowed('shop.example', ['shop.example'])).toBe(true);
    expect(webhookHostAllowed('evilshop.example', ['shop.example'])).toBe(false);
    expect(webhookHostAllowed('shop.example.evil.test', ['shop.example'])).toBe(false);
  });
});
