import { MAX_SERIES_PER_METRIC, MetricDefinitionError, MetricsRegistry } from './metrics-registry';

describe('MetricsRegistry', () => {
  it('renders counters and gauges in the Prometheus text format', () => {
    const registry = new MetricsRegistry();
    const requests = registry.counter('drive_test_total', 'Requests\nseen', ['route']);
    const open = registry.gauge('drive_test_open', 'Open jobs', ['market']);

    requests.inc({ route: '/a/:id' });
    requests.inc({ route: '/a/:id' }, 2);
    open.set({ market: 'AU' }, 4);
    open.set({ market: 'ZZ' }, 1);
    open.set({ market: 'AU' }, 3);

    expect(registry.render()).toContain(
      [
        '# HELP drive_test_total Requests\\nseen',
        '# TYPE drive_test_total counter',
        'drive_test_total{route="/a/:id"} 3',
        '# HELP drive_test_open Open jobs',
        '# TYPE drive_test_open gauge',
        'drive_test_open{market="AU"} 3',
        'drive_test_open{market="ZZ"} 1',
      ].join('\n'),
    );
  });

  it('renders a histogram with cumulative buckets, sum and count', () => {
    const registry = new MetricsRegistry();
    const duration = registry.histogram('drive_test_seconds', 'Time', ['route'], [0.1, 1]);

    duration.observe({ route: '/x' }, 0.05);
    duration.observe({ route: '/x' }, 0.5);
    duration.observe({ route: '/x' }, 3);

    expect(registry.render()).toContain(
      [
        'drive_test_seconds_bucket{route="/x",le="0.1"} 1',
        'drive_test_seconds_bucket{route="/x",le="1"} 2',
        'drive_test_seconds_bucket{route="/x",le="+Inf"} 3',
        'drive_test_seconds_sum{route="/x"} 3.55',
        'drive_test_seconds_count{route="/x"} 3',
      ].join('\n'),
    );
  });

  it('replaces a label value that is not a short token, so free text never leaves', () => {
    const registry = new MetricsRegistry();
    registry.counter('drive_test_total', 'x', ['route']).inc({ route: 'a "quoted"\nvalue' });

    const text = registry.render();
    expect(text).toContain('drive_test_total{route="invalid"} 1');
    expect(text).not.toContain('quoted');
  });

  it('keeps at most MAX_SERIES_PER_METRIC label sets and counts the rest as dropped', () => {
    const registry = new MetricsRegistry();
    const counter = registry.counter('drive_test_total', 'x', ['id']);
    for (let n = 0; n < MAX_SERIES_PER_METRIC + 5; n += 1) counter.inc({ id: `n${n}` });

    const text = registry.render();
    expect(text.match(/^drive_test_total\{/gm)).toHaveLength(MAX_SERIES_PER_METRIC);
    expect(text).toContain('drive_metrics_dropped_series_total 5');
  });

  it('ignores a negative counter step and a value that is not finite', () => {
    const registry = new MetricsRegistry();
    const counter = registry.counter('drive_test_total', 'x');
    const gauge = registry.gauge('drive_test_gauge', 'x');
    counter.inc({}, -1);
    counter.inc({}, Number.NaN);
    gauge.set({}, 2);
    gauge.set({}, Number.POSITIVE_INFINITY);

    const text = registry.render();
    expect(text).not.toMatch(/^drive_test_total /m);
    expect(text).toContain('drive_test_gauge 2');
  });

  it('answers the same metric for the same shape and refuses another shape', () => {
    const registry = new MetricsRegistry();
    const first = registry.gauge('drive_test', 'x', ['market']);

    expect(registry.gauge('drive_test', 'x', ['market'])).toBe(first);
    expect(() => registry.counter('drive_test', 'x', ['market'])).toThrow(MetricDefinitionError);
    expect(() => registry.gauge('drive_test', 'x', ['job'])).toThrow(MetricDefinitionError);
  });

  it.each(['bad-name', '1x', ''])('refuses the metric name %p', (name) => {
    expect(() => new MetricsRegistry().gauge(name, 'x')).toThrow(MetricDefinitionError);
  });

  it.each(['le', '__x', 'a-b'])('refuses the label name %p', (label) => {
    expect(() => new MetricsRegistry().gauge('drive_x', 'x', [label])).toThrow(
      MetricDefinitionError,
    );
  });

  it('runs collectors before rendering', () => {
    const registry = new MetricsRegistry();
    const gauge = registry.gauge('drive_test', 'x');
    let reads = 0;
    registry.collectOnRender(() => gauge.set({}, (reads += 1)));

    registry.render();
    expect(registry.render()).toContain('drive_test 2');
  });
});
