import { Temporal } from '@mondapac-drive/shared-kernel';
import type { CampaignState } from './campaign';
import { countsAt, countsOnDay, scheduleDays, windowOf } from './schedule';

// Working out a campaign's awards (handoff 98) from delivered deliveries and time online. Pure:
// the caller reads the facts and the awards already made, and applies the budget and caps.
// Only contractors' paid deliveries count (employees earn wages); declines, acceptance and
// ratings are never read (Fair Work, handoff 89 rule 5).

/** A delivered delivery as campaigns count it. */
export interface DeliveryFact {
  readonly deliveryId: string;
  readonly courierId: string;
  readonly serviceAreaCode: string;
  readonly deliveredAt: Temporal.Instant;
  /** The Market's local day and minute of `deliveredAt`. */
  readonly date: string;
  readonly minute: number;
  readonly payStatus: 'pending' | 'paid' | 'unpaid';
  /** A contractor's delivery pay before tax, minor units; null unless paid. */
  readonly earningMinor: bigint | null;
}

/** A span a courier was online; `end` null while still online. */
export interface OnlineSpan {
  readonly courierId: string;
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant | null;
}

/** An award the campaign owes, before the budget and caps. */
export interface Candidate {
  readonly courierId: string;
  readonly reason: string;
  readonly amountMinor: bigint;
  /** The local day the award belongs to (for caps and reports). */
  readonly date: string;
  /** When it was earned (the order awards are made in). */
  readonly at: Temporal.Instant;
}

/** When a referred driver's referral started, by the agents module; null when not referred. */
export type ReferralStarts = ReadonlyMap<string, Temporal.Instant>;

export interface EvaluationInput {
  readonly campaign: CampaignState;
  readonly facts: readonly DeliveryFact[];
  readonly online: readonly OnlineSpan[];
  readonly referrals: ReferralStarts;
  readonly now: Temporal.Instant;
  readonly timeZone: string;
  /** Minutes after a day's window before its guarantee is worked out. */
  readonly settleMinutes: number;
}

const inArea = (campaign: CampaignState, fact: DeliveryFact): boolean =>
  campaign.areas.length === 0 || campaign.areas.includes(fact.serviceAreaCode);

/** A paid delivery the campaign counts: area, day, weekday and daily window. */
export function counts(campaign: CampaignState, fact: DeliveryFact): boolean {
  return (
    fact.payStatus === 'paid' &&
    inArea(campaign, fact) &&
    countsAt(campaign.schedule, { date: fact.date, minute: fact.minute })
  );
}

const byTime = (a: DeliveryFact, b: DeliveryFact): number =>
  Temporal.Instant.compare(a.deliveredAt, b.deliveredAt) || (a.deliveryId < b.deliveryId ? -1 : 1);

function groupByCourier(facts: readonly DeliveryFact[]): Map<string, DeliveryFact[]> {
  const groups = new Map<string, DeliveryFact[]>();
  for (const fact of [...facts].sort(byTime)) {
    const list = groups.get(fact.courierId) ?? [];
    list.push(fact);
    groups.set(fact.courierId, list);
  }
  return groups;
}

/** Minutes of `spans` inside `[start, end)`, overlaps counted once. */
export function onlineMinutes(
  spans: readonly OnlineSpan[],
  start: Temporal.Instant,
  end: Temporal.Instant,
  now: Temporal.Instant,
): number {
  const clipped = spans
    .map((span) => {
      const from = Temporal.Instant.compare(span.start, start) > 0 ? span.start : start;
      const spanEnd = span.end ?? now;
      const to = Temporal.Instant.compare(spanEnd, end) < 0 ? spanEnd : end;
      return { from, to };
    })
    .filter(({ from, to }) => Temporal.Instant.compare(from, to) < 0)
    .sort((a, b) => Temporal.Instant.compare(a.from, b.from));
  let total = 0;
  let cursor: Temporal.Instant | null = null;
  for (const { from, to } of clipped) {
    const begin = cursor !== null && Temporal.Instant.compare(cursor, from) > 0 ? cursor : from;
    if (Temporal.Instant.compare(begin, to) < 0) {
      total += begin.until(to).total('milliseconds');
    }
    if (cursor === null || Temporal.Instant.compare(to, cursor) > 0) cursor = to;
  }
  return Math.floor(total / 60_000);
}

/** The longest run of consecutive schedule days a courier met `minPerDay` on, and the day it reached `days`. */
export function streakOf(
  campaign: CampaignState,
  facts: readonly DeliveryFact[],
  minPerDay: number,
  days: number,
): { readonly best: number; readonly current: number; readonly reachedOn: string | null } {
  const perDay = new Map<string, number>();
  for (const fact of facts) {
    if (counts(campaign, fact)) perDay.set(fact.date, (perDay.get(fact.date) ?? 0) + 1);
  }
  let run = 0;
  let best = 0;
  let reachedOn: string | null = null;
  let current = 0;
  for (const day of scheduleDays(campaign.schedule)) {
    if ((perDay.get(day) ?? 0) >= minPerDay) {
      run += 1;
      if (run > best) best = run;
      if (run >= days && reachedOn === null) reachedOn = day;
    } else {
      run = 0;
    }
    current = run;
  }
  return { best, current, reachedOn };
}

/**
 * Every award the campaign owes up to `now`, before the budget and caps: the caller drops those
 * already made (by courier and reason) and applies the rest in order.
 */
export function candidates(input: EvaluationInput): Candidate[] {
  const { campaign, now, timeZone } = input;
  const rule = campaign.rule;
  const counted = input.facts.filter(
    (fact) => Temporal.Instant.compare(fact.deliveredAt, now) <= 0,
  );
  const out: Candidate[] = [];
  switch (rule.kind) {
    case 'peak':
      for (const fact of counted.filter((item) => counts(campaign, item)).sort(byTime)) {
        out.push({
          courierId: fact.courierId,
          reason: `delivery:${fact.deliveryId}`,
          amountMinor: BigInt(rule.perDelivery),
          date: fact.date,
          at: fact.deliveredAt,
        });
      }
      break;
    case 'challenge':
      for (const [courierId, facts] of groupByCourier(counted.filter((f) => counts(campaign, f)))) {
        const goal = facts[rule.deliveries - 1];
        if (goal !== undefined) {
          out.push({
            courierId,
            reason: 'challenge',
            amountMinor: BigInt(rule.reward),
            date: goal.date,
            at: goal.deliveredAt,
          });
        }
      }
      break;
    case 'streak':
      for (const [courierId, facts] of groupByCourier(counted)) {
        const streak = streakOf(campaign, facts, rule.minPerDay, rule.days);
        if (streak.reachedOn !== null) {
          const last = facts.filter(
            (fact) => fact.date === streak.reachedOn && counts(campaign, fact),
          );
          const at = last[last.length - 1]?.deliveredAt ?? now;
          out.push({
            courierId,
            reason: 'streak',
            amountMinor: BigInt(rule.reward),
            date: streak.reachedOn,
            at,
          });
        }
      }
      break;
    case 'guarantee':
      out.push(...guaranteeCandidates(input, counted));
      break;
    case 'referral':
      for (const [courierId, facts] of groupByCourier(counted)) {
        const start = input.referrals.get(courierId);
        if (start === undefined) continue;
        // The referral must start inside the campaign's dates.
        const startDay = start.toZonedDateTimeISO(timeZone).toPlainDate().toString();
        if (startDay < campaign.schedule.from || startDay > campaign.schedule.to) continue;
        const deadline = start.add({ hours: 24 * rule.withinDays });
        const inWindow = facts.filter(
          (fact) =>
            fact.payStatus === 'paid' &&
            inArea(campaign, fact) &&
            Temporal.Instant.compare(fact.deliveredAt, start) >= 0 &&
            Temporal.Instant.compare(fact.deliveredAt, deadline) < 0,
        );
        const goal = inWindow[rule.deliveries - 1];
        if (goal !== undefined) {
          out.push({
            courierId,
            reason: 'referral',
            amountMinor: BigInt(rule.reward),
            date: goal.date,
            at: goal.deliveredAt,
          });
        }
      }
      break;
  }
  return out.sort((a, b) => Temporal.Instant.compare(a.at, b.at));
}

/**
 * A guarantee's top-ups: for each schedule day whose window ended `settleMinutes` ago, each
 * courier who made at least `minDeliveries` counted deliveries then is topped up to `hourly` per
 * minute online in the window, less the delivery pay of those deliveries (tips not counted).
 */
function guaranteeCandidates(input: EvaluationInput, facts: readonly DeliveryFact[]): Candidate[] {
  const { campaign, now, timeZone, settleMinutes } = input;
  if (campaign.rule.kind !== 'guarantee') return [];
  const rule = campaign.rule;
  const out: Candidate[] = [];
  for (const day of scheduleDays(campaign.schedule)) {
    const window = windowOf(campaign.schedule, day, timeZone);
    if (Temporal.Instant.compare(window.end.add({ minutes: settleMinutes }), now) > 0) continue;
    const dayFacts = facts.filter((fact) => fact.date === day && counts(campaign, fact));
    for (const [courierId, worked] of groupByCourier(dayFacts)) {
      if (worked.length < rule.minDeliveries) continue;
      const minutes = onlineMinutes(
        input.online.filter((span) => span.courierId === courierId),
        window.start,
        window.end,
        now,
      );
      const owed = (BigInt(rule.hourly) * BigInt(minutes)) / 60n;
      const earned = worked.reduce((sum, fact) => sum + (fact.earningMinor ?? 0n), 0n);
      if (owed > earned) {
        out.push({
          courierId,
          reason: `day:${day}`,
          amountMinor: owed - earned,
          date: day,
          at: window.end,
        });
      }
    }
  }
  return out;
}

export { countsOnDay };
