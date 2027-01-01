import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { Request, Response } from './app.ts';

const MAX_BODY_BYTES = 1_000_000;

export function createHttpServer(
  handle: (request: Request) => Promise<Response>,
  log: (event: string, fields: Record<string, unknown>) => void,
) {
  return createServer((incoming, outgoing) => {
    const correlationId = randomUUID();
    const chunks: Buffer[] = [];
    let size = 0;
    const reply = (response: Response) => {
      outgoing.writeHead(response.status, {
        'Content-Type': 'application/json',
        'X-Correlation-Id': correlationId,
      });
      outgoing.end(JSON.stringify(response.body));
    };
    incoming.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    incoming.on('end', () => {
      if (size > MAX_BODY_BYTES) return reply({ status: 413, body: {} });
      const path = (incoming.url ?? '/').split('?')[0] ?? '/';
      handle({
        method: incoming.method ?? 'GET',
        path,
        headers: incoming.headers,
        rawBody: Buffer.concat(chunks),
        correlationId,
      }).then(
        (response) => {
          log('request', {
            correlationId,
            // The carrier path holds a secret.
            path: path.startsWith('/carrier-service/') ? '/carrier-service' : path,
            status: response.status,
          });
          reply(response);
        },
        () => {
          log('request.error', { correlationId });
          reply({ status: 500, body: {} });
        },
      );
    });
  });
}
