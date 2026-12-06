import { NextResponse, type NextRequest } from 'next/server';
import { trackConfig } from './src/config.ts';
import { securityHeaders } from './src/security-headers.ts';

// Runs before every page and route (Next 16 "proxy"): sets the nonce and the security headers,
// and drops any cookie the browser sends, so no page or relay can read one. The page sets none.
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const headers = securityHeaders(
    nonce,
    process.env.NODE_ENV !== 'production',
    trackConfig().mapOrigins,
  );
  const forwarded = new Headers(request.headers);
  forwarded.delete('cookie');
  forwarded.delete('authorization');
  forwarded.set('x-nonce', nonce);
  forwarded.set('content-security-policy', headers['content-security-policy'] ?? '');
  const response = NextResponse.next({ request: { headers: forwarded } });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: [{ source: '/((?!_next/static|favicon.ico).*)' }],
};
