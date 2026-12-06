import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { httpMetrics, routeTemplateOf, UNMATCHED_ROUTE } from './http-metrics';
import { MetricsRegistry } from './metrics-registry';

function exchange(req: Partial<IncomingMessage> & Record<string, unknown>, statusCode: number) {
  const res = Object.assign(new EventEmitter(), { statusCode }) as unknown as ServerResponse;
  return { req: req as IncomingMessage, res };
}

describe('routeTemplateOf', () => {
  it('is the matched route template, never the path with its values', () => {
    expect(
      routeTemplateOf({
        url: '/tracking/links/secret-token',
        baseUrl: '',
        route: { path: '/tracking/links/:token' },
      } as never),
    ).toBe('/tracking/links/:token');
  });

  it('is "unmatched" when no route matched', () => {
    expect(routeTemplateOf({ url: '/nope/123' } as never)).toBe(UNMATCHED_ROUTE);
  });
});

describe('httpMetrics', () => {
  it('counts a finished request by method, route and status, and times it', () => {
    const registry = new MetricsRegistry();
    const middleware = httpMetrics(registry);
    const { req, res } = exchange(
      {
        method: 'GET',
        url: '/fleet/admin/couriers/abc',
        route: { path: '/fleet/admin/couriers/:id' },
      },
      200,
    );
    const next = jest.fn();

    middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    res.emit('finish');

    const text = registry.render();
    expect(text).toContain(
      'drive_http_requests_total{method="GET",route="/fleet/admin/couriers/:id",status="200"} 1',
    );
    expect(text).toContain(
      'drive_http_request_duration_seconds_count{method="GET",route="/fleet/admin/couriers/:id"} 1',
    );
    expect(text).not.toContain('abc');
  });

  it('labels an unknown method OTHER and an unrouted request unmatched', () => {
    const registry = new MetricsRegistry();
    const { req, res } = exchange({ method: 'PROPFIND', url: '/x' }, 404);

    httpMetrics(registry)(req, res, () => undefined);
    res.emit('finish');

    expect(registry.render()).toContain(
      'drive_http_requests_total{method="OTHER",route="unmatched",status="404"} 1',
    );
  });
});
