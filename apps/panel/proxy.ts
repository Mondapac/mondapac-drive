import { NextResponse, type NextRequest } from 'next/server';
import { panelHostFor } from './src/server/bff.ts';
import { panelConfig } from './src/server/config.ts';
import { answerDocumentPost } from './src/server/document-post.ts';
import { mapConfig } from './src/server/map-config.ts';
import { securityHeaders } from './src/server/security-headers.ts';

// Runs before every page and route (Next 16 "proxy"): sets the nonce and the security headers.
// Access control is not decided here; the relay and the page do that (ADR-0034 decision 6).
export function proxy(request: NextRequest) {
  const refused = answerDocumentPost(
    request.method,
    request.nextUrl,
    () => panelHostFor(panelConfig(), request.headers.get('host'))?.origin,
  );
  const nonce = btoa(crypto.randomUUID());
  const headers = securityHeaders(
    nonce,
    process.env.NODE_ENV !== 'production',
    mapConfig().origins,
  );
  if (refused !== null) {
    // The same headers as every page (HSTS, nosniff, referrer policy) on the empty 303 or 404.
    for (const [name, value] of Object.entries(headers)) refused.headers.set(name, value);
    return refused;
  }
  const forwarded = new Headers(request.headers);
  forwarded.set('x-nonce', nonce);
  forwarded.set('content-security-policy', headers['content-security-policy'] ?? '');
  const response = NextResponse.next({ request: { headers: forwarded } });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico).*)' }],
};
