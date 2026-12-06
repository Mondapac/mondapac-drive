import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MetricsRegistry } from './metrics-registry';

/** The Prometheus text exposition format the registry renders. */
export const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

/**
 * The internal metrics listener (handoff 58 item 1): `GET /metrics` on its own port, apart from
 * the API's public port, so the API's routes, guards and Market resolution never see it and the
 * port is simply not published. It answers nothing else: every other path or method is 404 or
 * 405, with no body that names the process.
 */
export class MetricsServer {
  #server: Server | undefined;

  constructor(private readonly registry: MetricsRegistry) {}

  /** Starts listening; resolves with the bound port (0 asks the system for a free one). */
  async listen(port: number, host: string): Promise<number> {
    const server = createServer((req, res) => {
      const path = (req.url ?? '').split('?', 1)[0];
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-content-type-options', 'nosniff');
      if (path !== '/metrics') {
        res.writeHead(404).end();
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' }).end();
        return;
      }
      let body: string;
      try {
        body = this.registry.render();
      } catch {
        res.writeHead(500).end();
        return;
      }
      res.writeHead(200, { 'content-type': METRICS_CONTENT_TYPE });
      res.end(req.method === 'HEAD' ? undefined : body);
    });
    // A scrape is one short request: no slow client keeps a socket.
    server.requestTimeout = 5000;
    server.headersTimeout = 5000;
    server.keepAliveTimeout = 5000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.#server = server;
    return (server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    if (server === undefined) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
