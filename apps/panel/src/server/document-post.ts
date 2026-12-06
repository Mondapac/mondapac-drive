// A form submitted before the page hydrated is sent by the browser itself: as a GET it would put
// email, password or code in the address bar, history, Referer and edge logs (issue #70), so every
// panel form says method="post". This answers such a POST to a page without reading its body: a
// 303 back to the same page as a GET, where the hydrated form works. The BFF relay under /api/ is
// the only place in the panel that takes a POST; the panel has no server actions.

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The response for a write sent to a page, or null when the request goes on to Next.js. */
/**
 * `origin` is the panel host the request named, from PANEL_HOSTS (undefined: not a panel host).
 */
export function answerDocumentPost(
  method: string,
  url: URL,
  origin: () => string | undefined,
): Response | null {
  if (READS.has(method.toUpperCase())) return null;
  const { pathname } = url;
  if (pathname === '/api' || pathname.startsWith('/api/')) return null;
  // Next.js needs an absolute Location here: the configured origin of this panel host, never one
  // taken from the request, so the redirect leads only back to the page the browser was on.
  const base = origin();
  if (base === undefined) {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  const target = new URL(`${pathname}${url.search}`, base);
  return new Response(null, {
    status: 303,
    headers: {
      location: target.href,
      'cache-control': 'private, no-store',
    },
  });
}
