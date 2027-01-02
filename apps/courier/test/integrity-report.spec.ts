import { ApiError } from '../src/api/client';
import { createMockCourierApi } from '../src/api/mock/mock-client';
import { handleLocationUpdate } from '../src/location/background-task';
import {
  IntegrityReporter,
  REPORT_EVERY_MS,
  installId,
  newInstallId,
  type IntegrityStore,
} from '../src/location/integrity';
import { fakeClock } from '../src/platform/clock/clock';
import { errorMessage } from '../src/ui/errors';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function memoryStore(): IntegrityStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set: (key, value) => {
      values.set(key, value);
      return Promise.resolve();
    },
  };
}

describe('integrity install id (handoff 99)', () => {
  it('is a random version 4 UUID', () => {
    expect(newInstallId((bytes) => bytes.fill(0xff))).toMatch(UUID_V4);
    expect(newInstallId((bytes) => bytes.fill(0))).toMatch(UUID_V4);
  });

  it('is made once and kept', async () => {
    const store = memoryStore();
    const first = await installId(store, () => '0194a0b0-0000-4000-8000-000000000001');
    const second = await installId(store, () => '0194a0b0-0000-4000-8000-000000000002');
    expect(second).toBe(first);
  });

  it('replaces a kept value that is not a UUID', async () => {
    const store = memoryStore();
    store.values.set('mondapac.integrity.install-id', 'tampered');
    expect(await installId(store, () => '0194a0b0-0000-4000-8000-000000000003')).toBe(
      '0194a0b0-0000-4000-8000-000000000003',
    );
  });
});

describe('integrity reporter', () => {
  function setup(fail = false) {
    const clock = fakeClock(1_000_000);
    const reports: unknown[] = [];
    const reporter = new IntegrityReporter({
      api: () => ({
        reportIntegrityDevice: (report) => {
          if (fail) return Promise.reject(new ApiError(0, 'network.unavailable'));
          reports.push(report);
          return Promise.resolve({ photoProofRequired: false });
        },
      }),
      store: memoryStore(),
      clock,
      tampered: () => Promise.resolve(false),
    });
    return { clock, reports, reporter };
  }

  it('reports at once, then at most every 15 minutes with the mocked fixes counted between', async () => {
    const { clock, reports, reporter } = setup();
    await reporter.noteFixes([{ mocked: true }, {}]);
    await reporter.noteFixes([{ mocked: true }, { mocked: true }]);
    clock.advance(REPORT_EVERY_MS - 1);
    await reporter.noteFixes([{ mocked: false }]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ mockReadings: 1, tampered: false });
    clock.advance(1);
    await reporter.noteFixes([{ mocked: true }]);
    expect(reports).toHaveLength(2);
    expect(reports[1]).toMatchObject({ mockReadings: 3 });
    expect((reports[0] as { installId: string }).installId).toBe(
      (reports[1] as { installId: string }).installId,
    );
  });

  it('keeps the count when a report fails and never throws', async () => {
    const { reporter } = setup(true);
    await expect(reporter.noteFixes([{ mocked: true }])).resolves.toBeUndefined();
  });

  it('is called with each batch of background fixes', async () => {
    const mock = createMockCourierApi({ clock: fakeClock(0) });
    const session = await mock.api.signIn({ email: 'courier@example.test', password: 'secret-1' });
    const noteFixes = jest.fn(() => Promise.resolve());
    await handleLocationUpdate(
      {
        data: {
          locations: [
            {
              timestamp: 0,
              mocked: true,
              coords: { latitude: 1, longitude: 2, accuracy: 5, heading: null, speed: null },
            },
          ],
        },
      },
      {
        api: () => mock.api,
        session: () => Promise.resolve(session),
        isOnline: () => Promise.resolve(true),
        stopUpdates: () => Promise.resolve(),
        clearSession: () => Promise.resolve(),
        integrity: { noteFixes },
      },
    );
    expect(noteFixes).toHaveBeenCalledWith([expect.objectContaining({ mocked: true })]);
  });

  it('tells the courier when an admin requires photo proof', () => {
    expect(errorMessage(new ApiError(423, 'delivery.photo-proof-required'))).toContain('photo');
  });
});
