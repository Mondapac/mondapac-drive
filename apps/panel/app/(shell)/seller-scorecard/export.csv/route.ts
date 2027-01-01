import { scorecardWithRatings } from '../../../../src/feedback/pickup-rating-read.ts';
import {
  parseScorecardQuery,
  scorecardApiPath,
  scorecardCsv,
  scorecardFileName,
  type Scorecard,
} from '../../../../src/sellers/scorecard.ts';
import { SELLER_KEYS } from '../../../../src/sellers/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { readSession } from '../../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

const plain = (status: number, text: string): Response =>
  new Response(text, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });

/**
 * The seller scorecard as a CSV file (package 101), for the same period and seller as the page:
 * figures per seller, money in minor units, cells guarded against spreadsheet formulas. Without
 * `delivery.seller.view` there is no file.
 */
export async function GET(request: Request): Promise<Response> {
  const read = await readSession();
  if (read.kind === 'signed-out') return plain(401, 'Sign in again to export the scorecard.');
  if (read.kind !== 'signed-in')
    return plain(503, 'The scorecard could not be exported. Try again.');
  if (!new Set(read.session.permissionKeys).has(SELLER_KEYS.view)) {
    return plain(403, 'Your role cannot read sellers.');
  }
  const query = parseScorecardQuery(Object.fromEntries(new URL(request.url).searchParams));
  const result = await serverGet<Scorecard>(scorecardApiPath(query));
  if (result.kind === 'signed-out') return plain(401, 'Sign in again to export the scorecard.');
  if (result.kind !== 'ok') return plain(503, 'The scorecard could not be exported. Try again.');
  const rated = await scorecardWithRatings(
    result.body,
    query.period,
    new Set(read.session.permissionKeys),
  );
  return new Response(scorecardCsv(rated.scores), {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${scorecardFileName(result.body)}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
