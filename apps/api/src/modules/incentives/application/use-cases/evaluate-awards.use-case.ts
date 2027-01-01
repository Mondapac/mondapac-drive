import {
  err,
  ok,
  Temporal,
  type CallContext,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { evaluatedUntil, exhaustCampaign, type CampaignState } from '../../domain/campaign';
import { candidates, type Candidate } from '../../domain/evaluation';
import { awardGranted } from '../../domain/events';
import type { IncentiveSettings } from '../../domain/settings';
import type { IncentivesDependencies } from '../dependencies';
import { ACCESS_DENIED, type IncentivesFailure } from '../failure';
import type { AwardMode, AwardRow, IncentivesConfiguration } from '../ports';

// The minute job's work (handoff 98): first the pay of newly delivered deliveries is read from
// payouts (contractors' deliveries only earn awards), then every campaign that may still owe
// awards is worked out, and the new awards are made in order within the campaign's budget, the
// courier's daily cap and the Market's monthly cap. In shadow an award is recorded and shown in
// the panel but never paid; when on, it is published for payouts to credit the courier.

/** The most deliveries whose pay one run reads. */
export const PAY_READS_PER_RUN = 200;
/** A delivery whose pay payouts has not recorded after this long counts as unpaid. */
export const PAY_WAIT_HOURS = 48;
/** The most awards one campaign makes in one run (the rest next minute). */
export const AWARDS_PER_RUN = 500;

export interface EvaluationSummary {
  readonly payResolved: number;
  readonly campaigns: number;
  readonly awards: number;
  readonly granted: number;
}

const isSystem = (context: CallContext) => context.actor.kind === 'system';

const monthOf = (date: string): { from: string; to: string } => {
  const first = Temporal.PlainDate.from(date).with({ day: 1 });
  return { from: first.toString(), to: first.add({ months: 1 }).subtract({ days: 1 }).toString() };
};

const minBig = (...values: bigint[]): bigint => values.reduce((a, b) => (b < a ? b : a));

/** Works out and makes the awards owed. Rule `system` (the `incentives.evaluate` job). */
export class EvaluateAwards extends UseCase<
  Record<string, never>,
  EvaluationSummary,
  IncentivesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.evaluate-awards',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<EvaluationSummary, IncentivesFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const config = this.deps.settings.get(context.market.marketId);
    const payResolved = await this.resolvePay(context);
    if (config.settings.state === 'off') {
      return ok({ payResolved, campaigns: 0, awards: 0, granted: 0 });
    }
    const now = this.deps.clock.now();
    const read = await this.deps.unitOfWork.run(
      context.market,
      async () =>
        ok(
          await this.deps.campaigns.toEvaluate(
            context.market,
            now,
            now.subtract({ hours: 24 * 120 }),
          ),
        ),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const due = read.value.filter(
      (campaign) => Temporal.Instant.compare(evaluatedUntil(campaign, config.settings), now) >= 0,
    );
    let awards = 0;
    let granted = 0;
    for (const campaign of due) {
      const made = await this.evaluate(context, campaign, config, now);
      if (!made.ok) return made;
      awards += made.value.awards;
      granted += made.value.granted;
    }
    return ok({ payResolved, campaigns: due.length, awards, granted });
  }

  /** Reads payouts' record of newly delivered deliveries (outside any unit). */
  private async resolvePay(context: CallContext): Promise<number> {
    const { market } = context;
    const { facts, outside, unitOfWork, clock } = this.deps;
    const pending = await unitOfWork.run(
      market,
      async () => ok(await facts.pendingPay(market, PAY_READS_PER_RUN)),
      { readOnly: true },
    );
    if (!pending.ok || pending.value.length === 0) return 0;
    const now = clock.now();
    const updates: { deliveryId: string; status: 'paid' | 'unpaid'; earning: bigint | null }[] = [];
    for (const fact of pending.value) {
      const pay = await outside.payOf(context, fact.deliveryId);
      if (pay.status === 'paid') {
        updates.push({ deliveryId: fact.deliveryId, status: 'paid', earning: pay.earningMinor });
      } else if (
        pay.status === 'unpaid' ||
        now.since(fact.deliveredAt).total('hours') > PAY_WAIT_HOURS
      ) {
        updates.push({ deliveryId: fact.deliveryId, status: 'unpaid', earning: null });
      }
    }
    if (updates.length === 0) return 0;
    await unitOfWork.run(market, async () => {
      for (const update of updates) {
        await facts.setPay(market, update.deliveryId, update.status, update.earning);
      }
      return ok(undefined);
    });
    return updates.length;
  }

  private async evaluate(
    context: CallContext,
    campaign: CampaignState,
    config: IncentivesConfiguration,
    now: Temporal.Instant,
  ): Promise<Result<{ awards: number; granted: number }, IncentivesFailure>> {
    const { market } = context;
    const { facts, awards, campaigns, outside, unitOfWork, outbox, ids } = this.deps;
    const settings: IncentiveSettings = config.settings;
    const until =
      Temporal.Instant.compare(now, evaluatedUntil(campaign, settings)) < 0
        ? now
        : evaluatedUntil(campaign, settings);
    const factsEnd =
      campaign.rule.kind === 'referral'
        ? until
        : Temporal.Instant.compare(until, campaign.endsAt) < 0
          ? until
          : campaign.endsAt;
    // A referral's drivers may have been referred before the campaign: their deliveries count
    // from the referral's start, which is inside the campaign's dates.
    const inputs = await unitOfWork.run(
      market,
      async () => {
        const list = await facts.deliveries(market, campaign.startsAt, factsEnd, {
          areas: campaign.areas,
        });
        const online =
          campaign.rule.kind === 'guarantee'
            ? await facts.online(market, campaign.startsAt, campaign.endsAt, [
                ...new Set(list.map((fact) => fact.courierId)),
              ])
            : [];
        return ok({ list, online });
      },
      { readOnly: true },
    );
    if (!inputs.ok) return inputs;
    const { list, online } = inputs.value;
    const referrals =
      campaign.rule.kind === 'referral'
        ? await outside.referralStarts(context, [...new Set(list.map((fact) => fact.courierId))])
        : new Map<string, Temporal.Instant>();
    const owed = candidates({
      campaign,
      facts: list,
      online,
      referrals,
      now,
      timeZone: config.timeZone,
      settleMinutes: settings.limits.settleMinutes,
    });
    if (owed.length === 0) return ok({ awards: 0, granted: 0 });
    const mode: AwardMode = settings.state === 'on' ? 'granted' : 'shadow';
    return unitOfWork.run(
      market,
      async () => {
        const stored = await campaigns.find(market, campaign.id);
        if (stored === undefined || stored.status !== 'approved')
          return ok({ awards: 0, granted: 0 });
        const made = await awards.keysOf(market, campaign.id);
        const fresh = owed
          .filter((candidate) => !made.has(`${candidate.courierId}|${candidate.reason}`))
          .slice(0, AWARDS_PER_RUN);
        if (fresh.length === 0) return ok({ awards: 0, granted: 0 });
        const spend = (await awards.spendOf(market, [campaign.id])).get(campaign.id);
        let budgetLeft = campaign.budgetMinor - (spend?.spentMinor ?? 0n);
        const dates = fresh.map((candidate) => candidate.date).sort();
        const courierDays = await awards.courierDays(
          market,
          [...new Set(fresh.map((candidate) => candidate.courierId))],
          dates[0]!,
          dates[dates.length - 1]!,
          mode,
        );
        const monthUsed = new Map<string, bigint>();
        const rows: AwardRow[] = [];
        const capPerDay = BigInt(settings.limits.maxPerCourierPerDay);
        const capPerMonth = BigInt(settings.limits.monthlyBudget);
        for (const candidate of fresh) {
          if (budgetLeft <= 0n) break;
          const dayKey = `${candidate.courierId}|${candidate.date}`;
          const usedToday = courierDays.get(dayKey) ?? 0n;
          const month = monthOf(candidate.date);
          let monthLeft: bigint | undefined;
          if (mode === 'granted' && capPerMonth > 0n) {
            const used =
              monthUsed.get(month.from) ??
              (await awards.total(market, month.from, month.to, 'granted'));
            monthUsed.set(month.from, used);
            monthLeft = capPerMonth - used;
          }
          const amount = minBig(
            candidate.amountMinor,
            budgetLeft,
            capPerDay > 0n ? capPerDay - usedToday : candidate.amountMinor,
            monthLeft ?? candidate.amountMinor,
          );
          const paid = amount > 0n ? amount : 0n;
          rows.push(this.row(candidate, campaign, mode, paid, ids.next<'Award'>(), now));
          budgetLeft -= paid;
          courierDays.set(dayKey, usedToday + paid);
          if (monthLeft !== undefined)
            monthUsed.set(month.from, (monthUsed.get(month.from) ?? 0n) + paid);
        }
        const inserted = await awards.insert(market, rows);
        const events = rows
          .filter((row) => inserted.has(row.id) && row.mode === 'granted' && row.amountMinor > 0n)
          .map((row) =>
            awardGranted.record({
              aggregateId: row.id,
              aggregateVersion: 1,
              occurredAt: now,
              payload: {
                awardId: row.id,
                campaignId: campaign.id,
                courierId: row.courierId as Id,
                amount: Number(row.amountMinor),
              },
            }),
          );
        if (events.length > 0) await outbox.append(context, events);
        if (budgetLeft <= 0n) {
          await campaigns.save(market, exhaustCampaign(stored), stored.version);
        }
        return ok({ awards: inserted.size, granted: events.length });
      },
      { isolation: 'serializable', timeoutMs: 20_000 },
    );
  }

  private row(
    candidate: Candidate,
    campaign: CampaignState,
    mode: AwardMode,
    amountMinor: bigint,
    id: Id<'Award'>,
    now: Temporal.Instant,
  ): AwardRow {
    return {
      id,
      campaignId: campaign.id,
      courierId: candidate.courierId,
      reason: candidate.reason,
      amountMinor,
      currency: campaign.currency,
      mode,
      date: candidate.date,
      recordedAt: now,
    };
  }
}
