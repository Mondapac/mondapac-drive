import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { mapConfig } from '../../../src/server/map-config.ts';
import { byteRange, mapDataFile } from '../../../src/server/map-data.ts';

// The self-hosted base map's files (handoff 61): the Market extract, read in byte ranges by the
// PMTiles reader in the browser, and the style's fonts and sprites. Public map data (OpenStreetMap
// through Protomaps): no session is needed, and nothing about deliveries or couriers is here.
export const dynamic = 'force-dynamic';

/** The largest range answered at once; PMTiles asks for 16 KiB to a few hundred KiB. */
const MAX_RANGE = 8 * 1024 * 1024;

export async function GET(
  request: Request,
  { params }: { readonly params: Promise<{ readonly path: string[] }> },
) {
  const named = mapDataFile((await params).path);
  if (named === null) return new Response(null, { status: 404 });
  const file = path.join(mapConfig().dataDir, named.relative);
  let size: number;
  let modified: number;
  try {
    const info = await stat(file);
    if (!info.isFile()) return new Response(null, { status: 404 });
    size = info.size;
    modified = info.mtimeMs;
  } catch {
    return new Response(null, { status: 404 });
  }
  // A new extract (another size or time) is a new ETag, so a reader never mixes two archives.
  const etag = `"${size.toString(36)}-${Math.trunc(modified).toString(36)}"`;
  const headers = new Headers({
    'content-type': named.contentType,
    'accept-ranges': 'bytes',
    etag,
    'cache-control': 'public, max-age=3600',
  });
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }
  const range = byteRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range === null) {
    // The fonts and sprites (and a client that reads the whole extract): streamed as they are.
    headers.set('content-length', String(size));
    const stream = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
    return new Response(stream, { status: 200, headers });
  }
  const length = range.end - range.start + 1;
  if (length > MAX_RANGE) {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const handle = await open(file, 'r');
  try {
    const body = Buffer.alloc(length);
    await handle.read(body, 0, length, range.start);
    headers.set('content-length', String(length));
    headers.set('content-range', `bytes ${range.start}-${range.end}/${size}`);
    return new Response(body, { status: 206, headers });
  } finally {
    await handle.close();
  }
}
