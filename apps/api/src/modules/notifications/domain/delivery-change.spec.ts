import { Temporal } from '@mondapac-drive/shared-kernel';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  feeLineWebhookBody,
  smsKindFor,
  webhookBody,
  type DeliveryChange,
} from './delivery-change';

const change = (overrides: Partial<DeliveryChange>): DeliveryChange => ({
  eventId: '0190a000-0000-7000-8000-000000000001',
  type: 'delivery.status-changed',
  occurredAt: Temporal.Instant.from('2026-11-02T00:00:00Z'),
  deliveryId: '0190a000-0000-7000-8000-000000000002',
  merchantId: 'm1',
  externalReference: 'ORD-1',
  status: 'ASSIGNED',
  ...overrides,
});

describe('what a delivery change sends', () => {
  it.each([
    [{ type: 'delivery.booked', status: 'DISPATCHING' }, 'booked'],
    [{ status: 'PICKED_UP' }, 'on_the_way'],
    [{ status: 'DELIVERED' }, 'delivered'],
    [{ status: 'DELIVERY_FAILED' }, 'failed'],
    [{ status: 'ASSIGNED' }, undefined],
    [{ status: 'AT_DROPOFF' }, undefined],
    [{ type: 'delivery.cancelled', status: 'CANCELLED' }, undefined],
  ] as const)('%o sends the SMS %s', (overrides, kind) => {
    expect(smsKindFor(change(overrides))).toBe(kind);
  });

  it.each(TEST_MARKET_IDS)('builds a body of ids and statuses only, in %s', (marketId) => {
    const body = webhookBody(marketId, change({ previousStatus: 'DISPATCHING' }));
    expect(body).toEqual({
      id: '0190a000-0000-7000-8000-000000000001',
      type: 'delivery.status-changed',
      occurredAt: '2026-11-02T00:00:00Z',
      marketId,
      data: {
        deliveryId: '0190a000-0000-7000-8000-000000000002',
        externalReference: 'ORD-1',
        status: 'ASSIGNED',
        previousStatus: 'DISPATCHING',
      },
    });
  });

  it.each(TEST_MARKET_IDS)(
    'adds the proof to a DELIVERED body only when given, in %s',
    (marketId) => {
      const proof = {
        method: 'pin' as const,
        deliveredAt: '2026-11-02T00:20:00Z',
        attempt: 1,
        temperatureCelsius: null,
      };
      expect(webhookBody(marketId, change({ status: 'DELIVERED', proof })).data.proof).toEqual(
        proof,
      );
      expect(webhookBody(marketId, change({ status: 'DELIVERED' })).data).not.toHaveProperty(
        'proof',
      );
    },
  );

  it.each(TEST_MARKET_IDS)('builds the fee-line body with the running total, in %s', (marketId) => {
    const body = feeLineWebhookBody(marketId, {
      eventId: '0190a000-0000-7000-8000-000000000009',
      occurredAt: Temporal.Instant.from('2026-11-02T01:00:00Z'),
      deliveryId: '0190a000-0000-7000-8000-000000000002',
      merchantId: 'm1',
      externalReference: 'ORD-1',
      feeLine: {
        id: '0190a000-0000-7000-8000-000000000003',
        kind: 'waiting-fee',
        amount: '120',
        tax: '11',
        currency: 'AUD',
        occurredAt: '2026-11-02T00:59:00Z',
        recordedAt: '2026-11-02T01:00:00Z',
        capped: false,
      },
      deliveryTotal: { amount: '1270', tax: '116', currency: 'AUD', lines: 2 },
    });
    expect(body).toMatchObject({
      id: '0190a000-0000-7000-8000-000000000009',
      type: 'delivery.fee-line-recorded',
      marketId,
      data: {
        deliveryId: '0190a000-0000-7000-8000-000000000002',
        externalReference: 'ORD-1',
        feeLine: { kind: 'waiting-fee', amount: '120' },
        deliveryTotal: { amount: '1270', lines: 2 },
      },
    });
    // The merchant id never leaves Drive in the body.
    expect(JSON.stringify(body)).not.toContain('"m1"');
  });
});
