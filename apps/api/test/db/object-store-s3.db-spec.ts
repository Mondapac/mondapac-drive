import { randomUUID } from 'node:crypto';
import { SystemClock } from '../../src/platform/clock/system-clock';
import { objectStoreChoice } from '../../src/platform/storage/object-store-config';
import { S3ObjectStore } from '../../src/platform/storage/s3-object-store';

/**
 * The S3 adapter against a real S3-compatible store (AWS S3, Cloudflare R2, MinIO, RustFS...).
 * Runs only when `OBJECT_STORE_TEST_BUCKET` and the other `OBJECT_STORE_TEST_*` settings name
 * an existing, empty test bucket (the same names as `OBJECT_STORE_*`, with `TEST_`); otherwise it
 * is skipped. Every object it writes is under a fresh prefix and deleted again.
 */
const testEnv = Object.fromEntries(
  Object.entries(process.env)
    .filter(([name]) => name.startsWith('OBJECT_STORE_TEST_'))
    .map(([name, value]) => [name.replace('OBJECT_STORE_TEST_', 'OBJECT_STORE_'), value]),
);
const enabled = testEnv.OBJECT_STORE_BUCKET !== undefined;

(enabled ? describe : describe.skip)('S3ObjectStore against a real store', () => {
  const choice = enabled
    ? objectStoreChoice(testEnv, {
        nodeEnv: 'test',
        nodeEnvExplicit: true,
        objectStoreDir: null,
      })
    : null;
  const store =
    choice?.kind === 's3' ? new S3ObjectStore(choice.config, new SystemClock()) : undefined!;
  const run = `run${randomUUID().replace(/-/g, '').slice(0, 12)}`;

  it.each(['AU', 'ZZ'])('round-trips, lists and signs a read link for %s', async (market) => {
    const prefix = `${run}/${market}`;
    await store.put(`${prefix}/docs/a`, Buffer.from('first'));
    await store.put(`${prefix}/docs/b`, Buffer.from('second'));
    try {
      expect((await store.get(`${prefix}/docs/a`))?.toString()).toBe('first');
      expect(await store.get(`${prefix}/docs/missing`)).toBeNull();
      expect((await store.list(`${prefix}/docs`, 10)).map((o) => o.key)).toEqual([
        `${prefix}/docs/a`,
        `${prefix}/docs/b`,
      ]);
      const link = await store.signedGetUrl(`${prefix}/docs/b`, 60);
      const response = await fetch(link!);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('second');
    } finally {
      await store.delete(`${prefix}/docs/a`);
      await store.delete(`${prefix}/docs/b`);
    }
    expect(await store.get(`${prefix}/docs/a`)).toBeNull();
  });
});
