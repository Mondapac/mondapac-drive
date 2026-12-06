import { request } from 'node:http';
import { MetricsRegistry } from './metrics-registry';
import { METRICS_CONTENT_TYPE, MetricsServer } from './metrics-server';

function get(port: number, path: string, method = 'GET') {
  return new Promise<{ status: number; type?: string; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, type: res.headers['content-type'], body }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

describe('MetricsServer', () => {
  const registry = new MetricsRegistry();
  registry.gauge('drive_test_up', 'x').set({}, 1);
  const server = new MetricsServer(registry);
  let port: number;

  beforeAll(async () => {
    port = await server.listen(0, '127.0.0.1');
  });
  afterAll(() => server.close());

  it('serves the registry at GET /metrics', async () => {
    const answer = await get(port, '/metrics');

    expect(answer).toMatchObject({ status: 200, type: METRICS_CONTENT_TYPE });
    expect(answer.body).toContain('drive_test_up 1');
  });

  it('answers 404 on any other path and 405 on another method, with no body', async () => {
    expect(await get(port, '/')).toEqual(expect.objectContaining({ status: 404, body: '' }));
    expect(await get(port, '/health')).toEqual(expect.objectContaining({ status: 404, body: '' }));
    expect(await get(port, '/metrics', 'POST')).toEqual(
      expect.objectContaining({ status: 405, body: '' }),
    );
  });

  it('closes twice without failing', async () => {
    const other = new MetricsServer(registry);
    await other.listen(0, '127.0.0.1');
    await other.close();
    await expect(other.close()).resolves.toBeUndefined();
  });
});
