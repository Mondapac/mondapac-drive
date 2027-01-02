import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { incidentMarkets } from '../../../../test/support/incidents-markets';
import { TEST_MARKETS, testMarketId } from '../../../../test/support/test-config';
import { INCIDENT_TYPE_CODES } from '../../../platform/market-config/incidents-config';
import { IncidentsDomainError } from './errors';
import { deliveryEvidenceFor, evidenceOf } from './evidence';
import {
  assign,
  checkAdjustment,
  close,
  courierOf,
  creditableOf,
  decideCredit,
  INCIDENT_TYPES,
  isOverdue,
  recordAdjustment,
  reopen,
  reportIncident,
  resolve,
  type Incident,
  type IncidentRules,
  type NewIncident,
} from './incident';

const NOW = Temporal.Instant.from('2027-01-02T00:00:00Z');
const ALICE = 'admin-alice';
const BOB = 'admin-bob';

function codeOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof IncidentsDomainError) return error.code;
    throw error;
  }
  return 'no error';
}

const delivery = {
  deliveryId: 'd-1',
  number: 1042,
  merchantId: 'm-1',
  sellerName: 'Halal Butcher',
  courierId: 'courier-1',
};

describe('incident types', () => {
  it('lists the same types as the Market file schema', () => {
    expect([...INCIDENT_TYPES]).toEqual([...INCIDENT_TYPE_CODES]);
  });
});

describe.each(TEST_MARKETS)('incidents (handoff 92) in %s', (code) => {
  const { rules } = incidentMarkets.get(testMarketId(code));
  const newIncident = (over: Partial<NewIncident> = {}, with_: IncidentRules = rules): Incident =>
    reportIncident(
      {
        id: 'i-1' as Id<'Incident'>,
        type: 'damaged',
        source: 'panel',
        summary: '  Box crushed on arrival ',
        delivery,
        reportedBy: ALICE,
        idempotencyKey: null,
        now: NOW,
        ...over,
      },
      with_,
    );
  const investigating = () => assign(newIncident(), ALICE, NOW);

  it('reports an open incident due after its type SLA, the summary trimmed', () => {
    const incident = newIncident();
    expect(incident).toMatchObject({
      status: 'open',
      summary: 'Box crushed on arrival',
      version: 1,
    });
    expect(incident.dueAt).toEqual(NOW.add({ hours: rules.types.damaged.slaHours }));
    expect(isOverdue(incident, incident.dueAt)).toBe(false);
    expect(isOverdue(incident, incident.dueAt.add({ seconds: 1 }))).toBe(true);
  });

  it('refuses a type or source that is off, a missing delivery and road types from merchants', () => {
    const off = { ...rules, types: { ...rules.types, late: { enabled: false, slaHours: 1 } } };
    expect(codeOf(() => newIncident({ type: 'late' }, off))).toBe('incident.type-off');
    expect(codeOf(() => newIncident({ source: 'tracking' }))).toBe(
      rules.sources.tracking ? 'no error' : 'incident.source-off',
    );
    expect(codeOf(() => newIncident({ delivery: null }))).toBe('incident.delivery-required');
    expect(codeOf(() => newIncident({ delivery: null, type: 'vehicle-accident' }))).toBe(
      'no error',
    );
    expect(codeOf(() => newIncident({ source: 'merchant', type: 'safety' }))).toBe(
      'incident.type-not-allowed',
    );
    expect(codeOf(() => newIncident({ summary: '   ' }))).toBe('validation.failed');
    expect(codeOf(() => newIncident({ summary: 'a\u202Eb' }))).toBe('validation.failed');
  });

  it('takes, resolves without credit, closes, and never resolves an open one', () => {
    expect(
      codeOf(() =>
        resolve(newIncident(), { by: ALICE, note: 'x', remainingOnDelivery: 0n, now: NOW }, rules),
      ),
    ).toBe('incident.wrong-status');
    const taken = investigating();
    expect(taken).toMatchObject({ status: 'investigating', ownerId: ALICE, version: 2 });
    const done = resolve(
      taken,
      { by: ALICE, note: 'Seller agreed', remainingOnDelivery: 0n, now: NOW },
      rules,
    );
    expect(done).toMatchObject({ status: 'resolved', resolution: 'no-credit', credit: null });
    const again = reopen(done, NOW);
    expect(again).toMatchObject({ status: 'investigating', resolution: null });
    expect(close(done, BOB, NOW)).toMatchObject({ status: 'closed', closedBy: BOB });
    expect(codeOf(() => close(taken, BOB, NOW))).toBe('incident.wrong-status');
  });

  it('applies a credit at or below the threshold at once', () => {
    const amount = rules.creditApprovalThreshold;
    const done = resolve(
      investigating(),
      {
        by: ALICE,
        note: 'Refund delivery',
        credit: { id: 'c-1', amount },
        remainingOnDelivery: rules.creditMax,
        now: NOW,
      },
      rules,
    );
    expect(done).toMatchObject({ status: 'resolved', resolution: 'credit' });
    expect(done.credit).toMatchObject({
      amount,
      currency: rules.currency,
      status: 'approved',
      decidedBy: ALICE,
    });
    expect(codeOf(() => reopen(done, NOW))).toBe('incident.credited');
  });

  it('holds a credit above the threshold for a second admin, never the proposer', () => {
    const amount = rules.creditApprovalThreshold + 1n;
    const pending = resolve(
      investigating(),
      {
        by: ALICE,
        note: 'Damaged goods',
        credit: { id: 'c-1', amount },
        remainingOnDelivery: rules.creditMax,
        now: NOW,
      },
      rules,
    );
    expect(pending).toMatchObject({ status: 'investigating', resolution: null });
    expect(pending.credit?.status).toBe('pending');
    expect(codeOf(() => decideCredit(pending, { by: ALICE, approve: true, now: NOW }))).toBe(
      'incident.same-admin',
    );
    expect(
      codeOf(() =>
        resolve(pending, { by: ALICE, note: 'x', remainingOnDelivery: 0n, now: NOW }, rules),
      ),
    ).toBe('incident.credit-pending');
    const approved = decideCredit(pending, { by: BOB, approve: true, now: NOW });
    expect(approved).toMatchObject({ status: 'resolved', resolution: 'credit', resolvedBy: ALICE });
    expect(approved.credit).toMatchObject({ status: 'approved', decidedBy: BOB });
    const refused = decideCredit(pending, { by: BOB, approve: false, now: NOW });
    expect(refused).toMatchObject({ status: 'investigating' });
    expect(refused.credit?.status).toBe('rejected');
    expect(codeOf(() => decideCredit(refused, { by: BOB, approve: true, now: NOW }))).toBe(
      'incident.no-pending-credit',
    );
  });

  it('caps a credit at the Market cap and at what billing can still credit', () => {
    expect(creditableOf(rules, rules.creditMax + 1n)).toBe(rules.creditMax);
    expect(creditableOf(rules, 300n)).toBe(300n);
    expect(creditableOf(rules, -5n)).toBe(0n);
    const credit = (amount: bigint, room: bigint) =>
      codeOf(() =>
        resolve(
          investigating(),
          {
            by: ALICE,
            note: 'n',
            credit: { id: 'c', amount },
            remainingOnDelivery: room,
            now: NOW,
          },
          rules,
        ),
      );
    expect(credit(301n, 300n)).toBe('incident.credit-out-of-range');
    expect(credit(rules.creditMax + 1n, rules.creditMax * 2n)).toBe('incident.credit-out-of-range');
    expect(credit(0n, 300n)).toBe('incident.credit-out-of-range');
    expect(credit(300n, 300n)).toBe('no error');
    const road = assign(newIncident({ delivery: null, type: 'safety' }), ALICE, NOW);
    expect(
      codeOf(() =>
        resolve(
          road,
          {
            by: ALICE,
            note: 'n',
            credit: { id: 'c', amount: 1n },
            remainingOnDelivery: 10n,
            now: NOW,
          },
          rules,
        ),
      ),
    ).toBe('incident.no-delivery');
  });

  it('adjusts a courier once, within the limit either way, never on a closed incident', () => {
    const taken = investigating();
    expect(courierOf(taken)).toBe('courier-1');
    expect(codeOf(() => checkAdjustment(taken, 0n, rules))).toBe(
      'incident.adjustment-out-of-range',
    );
    expect(codeOf(() => checkAdjustment(taken, -(rules.adjustmentMax + 1n), rules))).toBe(
      'incident.adjustment-out-of-range',
    );
    const adjusted = recordAdjustment(
      taken,
      { amount: -rules.adjustmentMax, entryId: 'e-1', by: ALICE, at: NOW },
      rules,
    );
    expect(adjusted.adjustment).toMatchObject({ amount: -rules.adjustmentMax, entryId: 'e-1' });
    expect(codeOf(() => checkAdjustment(adjusted, 100n, rules))).toBe('incident.already-adjusted');
    const noCourier = assign(
      newIncident({ delivery: { ...delivery, courierId: null } }),
      ALICE,
      NOW,
    );
    expect(codeOf(() => checkAdjustment(noCourier, 100n, rules))).toBe('incident.no-courier');
    const fromCourier = newIncident({
      delivery: null,
      type: 'vehicle-accident',
      source: 'courier',
      reportedBy: 'courier-9',
    });
    expect(courierOf(fromCourier)).toBe('courier-9');
  });

  it('points at the delivery evidence that bears on the type, and takes https links only', () => {
    expect(deliveryEvidenceFor('cold-chain-breach')).toContain('temperature-log');
    expect(deliveryEvidenceFor('not-received')).toContain('proof-photo');
    expect(
      codeOf(() =>
        evidenceOf({
          id: 'e',
          kind: 'photo',
          reference: 'http://x.example/a',
          addedBy: ALICE,
          now: NOW,
        }),
      ),
    ).toBe('validation.failed');
    expect(codeOf(() => evidenceOf({ id: 'e', kind: 'note', addedBy: ALICE, now: NOW }))).toBe(
      'validation.failed',
    );
    expect(
      evidenceOf({
        id: 'e',
        kind: 'photo',
        reference: 'https://x.example/a.jpg',
        addedBy: ALICE,
        now: NOW,
      }),
    ).toMatchObject({
      reference: 'https://x.example/a.jpg',
      note: null,
    });
  });
});
