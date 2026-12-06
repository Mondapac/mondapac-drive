/**
 * The metrics of one process, rendered in the Prometheus text format (version 0.0.4) by the
 * metrics server (handoff 58). Hand-written rather than a client library: three metric kinds,
 * no dependency, and a hard cap on series so a label can never grow without bound.
 *
 * What may be a label: a route template, a module or job name, a Market id, a status or
 * outcome from a closed list. Never an id, a path with values in it, or anything personal: a
 * label value is published to whoever scrapes the port. Values are checked against
 * {@link LABEL_VALUE} and a value that does not fit is replaced with `invalid`.
 */

/** Metric and label names (Prometheus data model). */
const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
/** A label value: a short token or route template, never free text. */
export const LABEL_VALUE = /^[A-Za-z0-9_.:/{}-]{0,120}$/;

/** The most series one metric keeps; further label sets are counted as dropped. */
export const MAX_SERIES_PER_METRIC = 500;

/** Seconds; covers a fast JSON answer up to a slow route call. */
export const DEFAULT_DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

export type Labels = Readonly<Record<string, string>>;

type Kind = 'counter' | 'gauge' | 'histogram';

interface Definition {
  readonly name: string;
  readonly help: string;
  readonly kind: Kind;
  readonly labelNames: readonly string[];
}

function escapeHelp(help: string): string {
  return help.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function formatNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return '+Inf';
  if (value === -Infinity) return '-Inf';
  return String(value);
}

function renderLabels(pairs: readonly (readonly [string, string])[]): string {
  if (pairs.length === 0) return '';
  return `{${pairs.map(([name, value]) => `${name}="${value}"`).join(',')}}`;
}

abstract class Metric {
  /** Keyed by the label values joined with a separator no value can hold. */
  protected readonly series = new Map<string, { labels: readonly string[]; state: unknown }>();

  constructor(
    readonly definition: Definition,
    private readonly onDropped: () => void,
  ) {}

  protected seriesFor<T>(labels: Labels, initial: () => T): T | undefined {
    const values = this.definition.labelNames.map((name) => {
      const value = labels[name] ?? '';
      return LABEL_VALUE.test(value) ? value : 'invalid';
    });
    const key = values.join('\u0000');
    const existing = this.series.get(key);
    if (existing !== undefined) return existing.state as T;
    if (this.series.size >= MAX_SERIES_PER_METRIC) {
      this.onDropped();
      return undefined;
    }
    const state = initial();
    this.series.set(key, { labels: values, state });
    return state;
  }

  protected labelPairs(values: readonly string[]): [string, string][] {
    return this.definition.labelNames.map((name, index) => [name, values[index]!]);
  }

  render(): string {
    const { name, help, kind } = this.definition;
    const lines = [`# HELP ${name} ${escapeHelp(help)}`, `# TYPE ${name} ${kind}`];
    for (const { labels, state } of this.series.values()) {
      lines.push(...this.renderSeries(this.labelPairs(labels), state));
    }
    return lines.join('\n');
  }

  protected abstract renderSeries(pairs: [string, string][], state: unknown): string[];
}

/** A value that only goes up, from process start. */
export class Counter extends Metric {
  inc(labels: Labels = {}, by = 1): void {
    if (!(by >= 0) || !Number.isFinite(by)) return;
    const state = this.seriesFor(labels, () => ({ value: 0 }));
    if (state !== undefined) state.value += by;
  }

  protected renderSeries(pairs: [string, string][], state: unknown): string[] {
    return [
      `${this.definition.name}${renderLabels(pairs)} ${formatNumber((state as { value: number }).value)}`,
    ];
  }
}

/** A value that is set to what was last measured. */
export class Gauge extends Metric {
  set(labels: Labels, value: number): void {
    if (!Number.isFinite(value)) return;
    const state = this.seriesFor(labels, () => ({ value: 0 }));
    if (state !== undefined) state.value = value;
  }

  protected renderSeries(pairs: [string, string][], state: unknown): string[] {
    return [
      `${this.definition.name}${renderLabels(pairs)} ${formatNumber((state as { value: number }).value)}`,
    ];
  }
}

interface HistogramState {
  readonly counts: number[];
  sum: number;
  count: number;
}

/** Observations counted into cumulative buckets, with their sum and count. */
export class Histogram extends Metric {
  constructor(
    definition: Definition,
    onDropped: () => void,
    readonly buckets: readonly number[],
  ) {
    super(definition, onDropped);
  }

  observe(labels: Labels, value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    const state = this.seriesFor<HistogramState>(labels, () => ({
      counts: this.buckets.map(() => 0),
      sum: 0,
      count: 0,
    }));
    if (state === undefined) return;
    for (const [index, bound] of this.buckets.entries()) {
      if (value <= bound) state.counts[index]! += 1;
    }
    state.sum += value;
    state.count += 1;
  }

  protected renderSeries(pairs: [string, string][], raw: unknown): string[] {
    const state = raw as HistogramState;
    const { name } = this.definition;
    const lines = this.buckets.map(
      (bound, index) =>
        `${name}_bucket${renderLabels([...pairs, ['le', formatNumber(bound)]])} ${state.counts[index]}`,
    );
    lines.push(`${name}_bucket${renderLabels([...pairs, ['le', '+Inf']])} ${state.count}`);
    lines.push(`${name}_sum${renderLabels(pairs)} ${formatNumber(state.sum)}`);
    lines.push(`${name}_count${renderLabels(pairs)} ${state.count}`);
    return lines;
  }
}

/** A metric name registered twice with a different shape. */
export class MetricDefinitionError extends Error {
  override readonly name = 'MetricDefinitionError';
}

/**
 * The registry of the process. Asking twice for the same name with the same shape answers the
 * same metric, so a job or a test may declare its metrics where it uses them.
 */
export class MetricsRegistry {
  readonly #metrics = new Map<string, Metric>();
  readonly #collectors: (() => void)[] = [];
  #dropped = 0;

  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.#define(
      { name, help, kind: 'counter', labelNames },
      (definition) => new Counter(definition, this.#onDropped),
    );
  }

  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.#define(
      { name, help, kind: 'gauge', labelNames },
      (definition) => new Gauge(definition, this.#onDropped),
    );
  }

  histogram(
    name: string,
    help: string,
    labelNames: readonly string[] = [],
    buckets: readonly number[] = DEFAULT_DURATION_BUCKETS,
  ): Histogram {
    const sorted = [...buckets].sort((a, b) => a - b);
    if (sorted.length === 0 || sorted.some((bound) => !Number.isFinite(bound))) {
      throw new MetricDefinitionError(`${name}: buckets must be finite numbers`);
    }
    return this.#define(
      { name, help, kind: 'histogram', labelNames },
      (definition) => new Histogram(definition, this.#onDropped, sorted),
    );
  }

  /** A function run before every render, to refresh gauges read from the process itself. */
  collectOnRender(collect: () => void): void {
    this.#collectors.push(collect);
  }

  /** The exposition text of every metric, in registration order. */
  render(): string {
    for (const collect of this.#collectors) collect();
    const blocks = [...this.#metrics.values()].map((metric) => metric.render());
    blocks.push(
      '# HELP drive_metrics_dropped_series_total Label sets refused because a metric was full',
      '# TYPE drive_metrics_dropped_series_total counter',
      `drive_metrics_dropped_series_total ${this.#dropped}`,
    );
    return `${blocks.join('\n')}\n`;
  }

  readonly #onDropped = (): void => {
    this.#dropped += 1;
  };

  #define<M extends Metric>(definition: Definition, create: (definition: Definition) => M): M {
    const { name, labelNames, kind } = definition;
    if (!METRIC_NAME.test(name)) throw new MetricDefinitionError(`Bad metric name: ${name}`);
    for (const label of labelNames) {
      if (!LABEL_NAME.test(label) || label === 'le' || label.startsWith('__')) {
        throw new MetricDefinitionError(`${name}: bad label name ${label}`);
      }
    }
    const existing = this.#metrics.get(name);
    if (existing !== undefined) {
      if (
        existing.definition.kind !== kind ||
        existing.definition.labelNames.join(',') !== labelNames.join(',')
      ) {
        throw new MetricDefinitionError(`${name} is already registered with another shape`);
      }
      return existing as M;
    }
    const metric = create(Object.freeze({ ...definition, labelNames: [...labelNames] }));
    this.#metrics.set(name, metric);
    return metric;
  }
}
