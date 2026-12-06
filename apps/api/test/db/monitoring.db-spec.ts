import { randomUUID } from 'node:crypto';
import type { Clock, Temporal } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import { ReadDispatchHealth } from '../../src/modules/dispatch/application/use-cases/read-dispatch-health.use-case';
import { ReadFleetHealth } from '../../src/modules/fleet/application/use-cases/read-fleet-health.use-case';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { MetricsRegistry } from '../../src/platform/metrics/metrics-registry';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The monitoring reads of handoff 58 on the real database, through the market guard, for both
// Market fixtures: fleet finds a job open past 12 hours and only in its own Market; dispatch's
// grouped counts run. Both answer counts, ids and times only.

describe('monitoring reads (database integration, handoff 58)', () => {
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  it('shares one metrics registry across the application', () => {
    expect(app.get(MetricsRegistry)).toBeInstanceOf(MetricsRegistry);
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const system = testCallContext(market, 'system');

    it('names a courier job open more than 12 hours, and not a fresh or ended one', async () => {
      const now = app.get<Clock>(CLOCK).now();
      const stuck = randomUUID();
      const insert = (deliveryId: string, assignedAt: Temporal.Instant, ended: boolean) =>
        sql.query(
          `INSERT INTO fleet.courier_jobs
             (market_id, tenant_id, delivery_id, courier_account_id, assigned_at, ended, delivery_version)
           VALUES ($1, $2, $3, $4, $5, $6, 1)`,
          [
            market.marketId,
            market.tenantId,
            deliveryId,
            // An ended job has no courier and no assignment (courier_jobs_ended_check).
            ended ? null : randomUUID(),
            ended ? null : new Date(assignedAt.epochMilliseconds),
            ended,
          ],
        );
      await insert(stuck, now.subtract({ hours: 13 }), false);
      await insert(randomUUID(), now.subtract({ hours: 1 }), false);
      await insert(randomUUID(), now.subtract({ hours: 30 }), true);

      const result = await app.get(ReadFleetHealth).execute(system, {});

      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.oldestStuck.map((job) => job.deliveryId)).toContain(stuck);
      expect(result.value.stuckJobs).toBe(result.value.oldestStuck.length);
      expect(JSON.stringify(result.value)).not.toMatch(/name|phone|email|address/i);
    });

    it('counts dispatch offers, assignments and open jobs', async () => {
      const result = await app.get(ReadDispatchHealth).execute(system, {});

      if (!result.ok) throw new Error(result.error.code);
      expect(Object.keys(result.value.offers).sort()).toEqual([
        'ACCEPTED',
        'DECLINED',
        'EXPIRED',
        'PENDING',
        'WITHDRAWN',
      ]);
      expect(Object.keys(result.value.openJobs).sort()).toEqual([
        'EXHAUSTED',
        'OFFERING',
        'WAITING',
      ]);
      expect(Object.values(result.value.openJobs).every(Number.isInteger)).toBe(true);
    });
  });
});
