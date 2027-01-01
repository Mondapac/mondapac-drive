import { MissingClientAddressError } from '@mondapac-drive/panel-server';
import { panelConfig } from '../../../../src/server/config.ts';
import { panelHostFor, upstreamHeaders } from '../../../../src/server/bff.ts';

/**
 * The merchant portal's `/session-ended`: asks the API for the merchant session once more and relays
 * the clearing `Set-Cookie`, then sends the browser to the portal's sign-in with the notice.
 */
export async function GET(request: Request): Promise<Response> {
  const config = panelConfig();
  const host = panelHostFor(config, request.headers.get('host'));
  if (host === undefined) return new Response(null, { status: 404 });
  const headers = new Headers({ location: `${host.origin}/merchant/sign-in?notice=session-ended` });
  headers.set('cache-control', 'private, no-store');
  try {
    const upstream = await fetch(`${config.apiBaseUrl}/identity/merchant-user/session`, {
      headers: upstreamHeaders(request, host, config),
      cache: 'no-store',
      redirect: 'manual',
    });
    const cookies = upstream.headers.getSetCookie();
    if (upstream.ok && cookies.length === 0) {
      return new Response(null, {
        status: 303,
        headers: { location: `${host.origin}/merchant`, 'cache-control': 'private, no-store' },
      });
    }
    for (const cookie of cookies) headers.append('set-cookie', cookie);
  } catch (error) {
    if (error instanceof MissingClientAddressError) {
      console.log(JSON.stringify({ msg: 'panel.merchant-session-ended.client-address-missing' }));
    }
  }
  return new Response(null, { status: 303, headers });
}
