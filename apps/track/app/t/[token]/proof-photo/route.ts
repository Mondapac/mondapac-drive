import { trackConfig, trackHostFor } from '../../../../src/config.ts';
import { relayPhoto } from '../../../../src/feedback-api.ts';
import { pageLimiter } from '../../../../src/rate-limit.ts';

export const dynamic = 'force-dynamic';

/** The proof photo of a delivered delivery (package 95), while the Market shows it. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  const config = trackConfig();
  const host = trackHostFor(config, request.headers.get('host'));
  const none = new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  if (host === undefined) return none;
  const address = request.headers.get('x-drive-client-address') ?? 'unknown';
  if (!pageLimiter.take(address, Date.now())) {
    return new Response(null, { status: 429, headers: { 'cache-control': 'no-store' } });
  }
  return relayPhoto(config, host, request.headers, token);
}
