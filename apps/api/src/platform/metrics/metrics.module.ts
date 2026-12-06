import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { MetricsRegistry } from './metrics-registry';
import { MetricsServer } from './metrics-server';

/** Gauges read from the process itself at every scrape. */
export function registerProcessMetrics(registry: MetricsRegistry): void {
  const memory = registry.gauge(
    'drive_process_resident_memory_bytes',
    'Resident memory of the process',
  );
  const heap = registry.gauge('drive_process_heap_used_bytes', 'V8 heap in use');
  const uptime = registry.gauge(
    'drive_process_uptime_seconds',
    'Seconds since the process started',
  );
  registry.collectOnRender(() => {
    const usage = process.memoryUsage();
    memory.set({}, usage.rss);
    heap.set({}, usage.heapUsed);
    uptime.set({}, process.uptime());
  });
}

/** Starts the metrics listener when `METRICS_PORT` is set, and stops it with the application. */
@Injectable()
class MetricsLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Metrics');
  readonly #server: MetricsServer;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    registry: MetricsRegistry,
  ) {
    this.#server = new MetricsServer(registry);
    registerProcessMetrics(registry);
  }

  async onApplicationBootstrap(): Promise<void> {
    const { metrics } = this.config;
    if (metrics === null) return;
    const port = await this.#server.listen(metrics.port, metrics.host);
    this.logger.log({ msg: 'metrics.listening', port });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#server.close();
  }
}

/**
 * Process metrics (handoff 58): one {@link MetricsRegistry} per process, global so the HTTP
 * middleware, the relay, the scheduler and modules' jobs record into it, and the internal
 * listener that serves it. Both roles have it; the api counts requests, the worker the relay,
 * event deliveries, job runs and the domain gauges its jobs measure.
 */
@Global()
@Module({
  providers: [
    { provide: MetricsRegistry, useFactory: () => new MetricsRegistry() },
    MetricsLifecycle,
  ],
  exports: [MetricsRegistry],
})
export class MetricsModule {}
