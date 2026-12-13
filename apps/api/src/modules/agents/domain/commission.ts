import { scaleMoney, type Id, type Money, type Temporal } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';
import { BPS } from './rates';

/**
 * One paid delivery of a recruited driver, as payouts recorded it: what the driver earned for
 * it, before tax (contractors only: an employee earns nothing per delivery).
 */
export interface DriverDelivery {
  readonly deliveryId: string;
  readonly courierId: string;
  readonly earning: Money;
  readonly occurredAt: Temporal.Instant;
}

/** One commission line: what one delivery of a recruited driver earned the agent. */
export interface CommissionLine {
  readonly id: Id<'CommissionLine'>;
  readonly deliveryId: string;
  readonly agentId: Id<'Agent'>;
  readonly referralId: Id<'Referral'>;
  readonly courierId: string;
  readonly driverEarning: Money;
  readonly rateBps: number;
  readonly commission: Money;
  readonly occurredAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
  readonly statementId: Id<'Statement'> | null;
}

/**
 * The commission on `base` at `rateBps`: `base x rateBps / 10 000`, rounded half away from zero
 * to the currency's minor unit.
 */
export function commissionOf(base: Money, rateBps: number): Money {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > BPS) {
    throw new AgentsDomainError('validation.failed', 'rateBps must be from 0 to 10000');
  }
  return scaleMoney(base, BigInt(rateBps), BigInt(BPS), 'half-up');
}
