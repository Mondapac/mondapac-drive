// Security headers of every response of the tracking page (package 54): a strict nonce-based
// Content-Security-Policy with the map's tile origins only, no referrer (the token is in the
// path), frame-ancestors none, nosniff, a closed Permissions-Policy (the page never asks for
// the recipient's location), no caching, no indexing and, in production, HSTS. Pure.

export function contentSecurityPolicy(
  nonce: string,
  development: boolean,
  mapOrigins: readonly string[] = [],
): string {
  const map = mapOrigins.length === 0 ? '' : ` ${mapOrigins.join(' ')}`;
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data:${map === '' ? '' : ` blob:${map}`}`,
    "font-src 'self'",
    `connect-src 'self'${map}`,
    ...(map === '' ? [] : ["worker-src 'self'"]),
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaders(
  nonce: string,
  development: boolean,
  mapOrigins: readonly string[] = [],
): Record<string, string> {
  const headers: Record<string, string> = {
    'content-security-policy': contentSecurityPolicy(nonce, development, mapOrigins),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'x-robots-tag': 'noindex, nofollow, noarchive',
    'cache-control': 'no-store',
  };
  if (!development) headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  return headers;
}
