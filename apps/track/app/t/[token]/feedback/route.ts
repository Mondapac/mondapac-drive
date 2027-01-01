import { trackConfig, trackHostFor } from '../../../../src/config.ts';
import {
  fromThisPage,
  jsonResponse,
  readSmallJson,
  readWrite,
  relayWrite,
} from '../../../../src/feedback-api.ts';
import { feedbackLimiter } from '../../../../src/rate-limit.ts';

export const dynamic = 'force-dynamic';

/**
 * The page's writes (package 95): instructions, a new window, a rating, a problem report and a
 * tip, relayed to the API's token-scoped feedback routes. Only from this page (same origin),
 * small JSON rebuilt field by field, and its own per-address budget.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  const config = trackConfig();
  const host = trackHostFor(config, request.headers.get('host'));
  if (host === undefined) return jsonResponse(404, { code: 'unavailable' });
  if (!fromThisPage(request.headers)) return jsonResponse(403, { code: 'forbidden' });
  const address = request.headers.get('x-drive-client-address') ?? 'unknown';
  if (!feedbackLimiter.take(address, Date.now())) return jsonResponse(429, { code: 'busy' });
  const write = readWrite(await readSmallJson(request));
  if (write === undefined) return jsonResponse(400, { code: 'invalid' });
  const lang = new URL(request.url).searchParams.get('lang');
  return relayWrite(config, host, request.headers, token, write, lang);
}
