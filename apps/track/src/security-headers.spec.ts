import { describe, expect, it } from 'vitest';
import { securityHeaders } from './security-headers.ts';

describe('securityHeaders', () => {
  it('is strict: nonce scripts, no referrer, no caching, no indexing, no location', () => {
    const headers = securityHeaders('n0nce', false);
    const csp = headers['content-security-policy'];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' 'nonce-n0nce' 'strict-dynamic'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-robots-tag']).toContain('noindex');
    expect(headers['permissions-policy']).toContain('geolocation=()');
    expect(headers['strict-transport-security']).toBeDefined();
  });

  it('opens the map origins only to images, connections and the same-origin worker', () => {
    const csp = securityHeaders('n', true, ['https://tiles.example.com'])[
      'content-security-policy'
    ];
    expect(csp).toContain("connect-src 'self' https://tiles.example.com");
    expect(csp).toContain("img-src 'self' data: blob: https://tiles.example.com");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("'unsafe-eval'");
  });
});
