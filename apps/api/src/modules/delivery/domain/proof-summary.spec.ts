import { Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryHistoryEntry } from './delivery';
import { proofSummaryBody, proofSummaryOf } from './proof-summary';

const at = (time: string) => Temporal.Instant.from(`2027-01-04T${time}:00Z`);
const step = (type: DeliveryHistoryEntry['type'], time: string, extra = {}) =>
  ({ type, status: 'PICKED_UP', at: at(time), ...extra }) as DeliveryHistoryEntry;

describe('proofSummaryOf (package 109)', () => {
  it('is null before the delivery is delivered', () => {
    expect(proofSummaryOf({ attempt: 1, history: [step('picked_up', '01:00')] })).toBeNull();
  });

  it('names the method, time, attempt and door temperature, never the PIN or photo', () => {
    const proof = proofSummaryOf({
      attempt: 2,
      history: [
        step('picked_up', '01:00'),
        step('delivered', '01:20', {
          proof: { kind: 'photo', photoRef: '0190aaaa-0000-7000-8000-000000000001' },
          temperatureCelsius: 3.5,
        }),
      ],
    });
    expect(proofSummaryBody(proof!)).toEqual({
      method: 'photo',
      deliveredAt: '2027-01-04T01:20:00Z',
      attempt: 2,
      temperatureCelsius: 3.5,
    });
    expect(JSON.stringify(proofSummaryBody(proof!))).not.toContain('0190aaaa');
  });

  it('answers a null method when no proof was asked', () => {
    const proof = proofSummaryOf({ attempt: 1, history: [step('delivered', '02:00')] });
    expect(proof).toMatchObject({ method: null, temperatureCelsius: null });
  });
});
