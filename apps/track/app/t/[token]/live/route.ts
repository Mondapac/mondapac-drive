import { trackConfig, trackHostFor } from '../../../../src/config.ts';
import { pageLimiter } from '../../../../src/rate-limit.ts';
import { endedStream, relayStream } from '../../../../src/tracking-api.ts';

export const dynamic = 'force-dynamic';

/** The page's live channel: the API's server-sent events of this link, relayed unbuffered. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  const config = trackConfig();
  const host = trackHostFor(config, request.headers.get('host'));
  if (host === undefined) return endedStream('unavailable');
  const address = request.headers.get('x-drive-client-address') ?? 'unknown';
  if (!pageLimiter.take(address, Date.now())) {
    return new Response(null, { status: 429, headers: { 'cache-control': 'no-store' } });
  }
  return relayStream(config, host, request.headers, token, request.signal);
}
