import { deliveriesCsv, readExportRows } from '../../../../src/deliveries/export-csv.ts';
import { parseListFilter } from '../../../../src/deliveries/filters.ts';
import { namesFor } from '../../../../src/deliveries/names.ts';
import type { DeliveryRowPage } from '../../../../src/deliveries/types.ts';
import { exportZone } from '../../../../src/deliveries/zone.ts';
import { PERMISSION } from '../../../../src/ops/types.ts';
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
 * The delivery list of a filter as a CSV file (package 64): the same filter as the list, every
 * page up to 5,000 rows, times in the delivery screens' zone. It carries no recipient name,
 * phone or address. Signed-out visitors and sessions without `delivery.delivery.view` get no file.
 */
export async function GET(request: Request): Promise<Response> {
  const read = await readSession();
  if (read.kind === 'signed-out') return plain(401, 'Sign in again to export deliveries.');
  if (read.kind !== 'signed-in') return plain(503, 'Deliveries could not be exported. Try again.');
  const { session } = read;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(PERMISSION.deliveryView)) return plain(403, 'Your role cannot read deliveries.');
  const filter = parseListFilter(Object.fromEntries(new URL(request.url).searchParams));
  const [rows, names] = await Promise.all([
    readExportRows(filter, (path) => serverGet<DeliveryRowPage>(path)),
    namesFor(keys),
  ]);
  if (rows.kind === 'signed-out') return plain(401, 'Sign in again to export deliveries.');
  if (rows.kind !== 'ok') return plain(503, 'Deliveries could not be exported. Try again.');
  const zone = exportZone();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
  return new Response(deliveriesCsv(rows.rows, names.couriers, zone), {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="deliveries-${day}${rows.truncated ? '-first-5000' : ''}.csv"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
