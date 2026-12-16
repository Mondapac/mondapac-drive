import { parseId, Temporal, type CallContext } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import { notificationSettings } from '../../../../../test/support/notifications-markets';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS, testMarketId } from '../../../../../test/support/test-config';
import { UuidV7IdGenerator } from '../../../../platform/ids/uuid-v7-id-generator';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SmsKind } from '../../domain/delivery-change';
import type {
  ArrivingDeliveries,
  DeliveryContacts,
  NotificationSettingsProvider,
  OutboundRepository,
  SmsMessage,
} from '../ports';
import { MAX_QUEUED_PER_SWEEP, QueueArrivingSms } from './queue-arriving-sms.use-case';

const NOW = Temporal.Instant.from('2026-12-16T00:00:00Z');

const deliveryId = (n: number): string => {
  const parsed = parseId(`0195f000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

/** The SMS queue's unique key (market, delivery, kind) in memory. */
class InMemorySms implements Pick<OutboundRepository, 'insertSms' | 'deliveriesWithSms'> {
  rows: SmsMessage[] = [];
  insertSms(_market: unknown, message: SmsMessage) {
    if (
      this.rows.some((row) => row.deliveryId === message.deliveryId && row.kind === message.kind)
    ) {
      return Promise.resolve(0);
    }
    this.rows.push(message);
    return Promise.resolve(1);
  }
  deliveriesWithSms(_market: unknown, kind: SmsKind, ids: readonly string[]) {
    return Promise.resolve(
      new Set(
        this.rows
          .filter((row) => row.kind === kind && ids.includes(row.deliveryId))
          .map((row) => row.deliveryId),
      ),
    );
  }
}

describe.each(TEST_MARKETS)('queueing the arriving SMS in %s', (code) => {
  const marketId = testMarketId(code);
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'notif-arriving-0001');
  const file = notificationSettings.get(marketId);

  function setup(enabled = file.sms.arriving.enabled) {
    const clock = new FixedClock(NOW);
    const outbound = new InMemorySms();
    const asked: number[] = [];
    let arrivingNow: string[] = [];
    const arriving: ArrivingDeliveries = {
      within: (_context: CallContext, radiusMetres: number) => {
        asked.push(radiusMetres);
        return Promise.resolve(arrivingNow);
      },
    };
    // Every delivery is known to the delivery module but number 9999.
    const unknownId = deliveryId(9999);
    const referenceOfId = (id: string) =>
      id === unknownId ? undefined : `ORD-${parseInt(id.slice(-12), 16)}`;
    const contacts: DeliveryContacts = {
      referenceOf: (_context, id) => {
        const reference = referenceOfId(id);
        return Promise.resolve(
          reference === undefined ? undefined : { merchantId: 'm-1', externalReference: reference },
        );
      },
      contactOf: () => Promise.reject(new Error('not read by the sweep')),
    };
    const settings: NotificationSettingsProvider = {
      get: () => ({ ...file, sms: { ...file.sms, arriving: { ...file.sms.arriving, enabled } } }),
    };
    const unitOfWork = {
      run: (_market: unknown, work: () => Promise<unknown>) => work(),
    } as unknown as UnitOfWork;
    const sweep = new QueueArrivingSms(openGate(), {
      arriving,
      contacts,
      outbound: outbound as unknown as OutboundRepository,
      settings,
      unitOfWork,
      ids: new UuidV7IdGenerator(clock),
      clock,
    });
    return {
      outbound,
      asked,
      sweep,
      arrive: (...ids: string[]) => {
        arrivingNow = ids;
      },
    };
  }

  it(`follows the Market file's switch (${code === 'AU' ? 'off' : 'on'})`, async () => {
    const s = setup();
    s.arrive(deliveryId(1));
    const swept = await s.sweep.execute(system, {});
    if (file.sms.arriving.enabled) {
      expect(swept).toEqual({ ok: true, value: { arriving: 1, queued: 1 } });
      expect(s.asked).toEqual([file.sms.arriving.radiusMetres]);
    } else {
      expect(swept).toEqual({ ok: true, value: { arriving: 0, queued: 0 } });
      expect(s.asked).toEqual([]);
      expect(s.outbound.rows).toEqual([]);
    }
  });

  it('queues one arriving SMS per delivery, however often the courier is near', async () => {
    const s = setup(true);
    s.arrive(deliveryId(1), deliveryId(2));
    expect(await s.sweep.execute(system, {})).toEqual({
      ok: true,
      value: { arriving: 2, queued: 2 },
    });
    expect(await s.sweep.execute(system, {})).toEqual({
      ok: true,
      value: { arriving: 2, queued: 0 },
    });
    expect(s.outbound.rows).toHaveLength(2);
    expect(s.outbound.rows[0]).toMatchObject({
      deliveryId: deliveryId(1),
      kind: 'arriving',
      reference: 'ORD-1',
      status: 'pending',
      attempts: 0,
      providerMessageId: null,
    });
    expect(s.outbound.rows[0]!.eventId).not.toBe(s.outbound.rows[1]!.eventId);
  });

  it('queues a bounded batch per sweep and the rest on the next one', async () => {
    const s = setup(true);
    const many = Array.from({ length: MAX_QUEUED_PER_SWEEP + 3 }, (_, i) => deliveryId(i + 1));
    s.arrive(...many);
    expect(await s.sweep.execute(system, {})).toEqual({
      ok: true,
      value: { arriving: many.length, queued: MAX_QUEUED_PER_SWEEP },
    });
    expect(await s.sweep.execute(system, {})).toEqual({
      ok: true,
      value: { arriving: many.length, queued: 3 },
    });
    expect(s.outbound.rows).toHaveLength(many.length);
  });

  it('skips a delivery the delivery module does not know', async () => {
    const s = setup(true);
    s.arrive(deliveryId(1), deliveryId(9999));
    expect(await s.sweep.execute(system, {})).toEqual({
      ok: true,
      value: { arriving: 2, queued: 1 },
    });
    expect(s.outbound.rows.map((row) => row.deliveryId)).toEqual([deliveryId(1)]);
  });

  it('is for the system actor only', async () => {
    const s = setup(true);
    await expectSystemOnly(code, (context) => s.sweep.execute(context, {}));
  });
});
