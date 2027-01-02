import type { MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import { addSignal, openCase, type Signal } from '../domain/case';
import { modeOf, scoreOf, type Finding, type IntegritySettings } from '../domain/signals';
import type { IntegrityDependencies } from './dependencies';

/** What raising a finding did: nothing (off, or raised lately), a shadow signal or a live one. */
export type Raised = 'none' | 'shadow' | 'on';

/**
 * Records a finding about a courier under the Market's switch for its kind, inside the caller's
 * unit: off records nothing; a signal of the same kind about the same courier and subject in the
 * last `repeatHours` records nothing; shadow records a signal outside any case; on adds it to the
 * courier's open case, opening one if there is none. Nothing else happens: no courier is
 * penalised by the system (handoff 89 rule 5).
 */
export async function raise(
  deps: IntegrityDependencies,
  market: MarketContext,
  settings: IntegritySettings,
  courierId: string,
  finding: Finding,
  now: Temporal.Instant,
): Promise<Raised> {
  const mode = modeOf(settings, finding.kind);
  if (mode === 'off') return 'none';
  const since = now.subtract({ hours: settings.repeatHours });
  if (await deps.store.signalSince(market, courierId, finding.kind, finding.subject, since)) {
    return 'none';
  }
  const score = scoreOf(settings, finding.kind);
  let caseId: Signal['caseId'] = null;
  if (mode === 'on') {
    const open = await deps.store.findOpenCase(market, courierId);
    if (open === undefined) {
      const created = openCase({ id: deps.ids.next(), courierId, score, at: now });
      await deps.store.saveCase(market, created, undefined);
      caseId = created.id;
    } else {
      await deps.store.saveCase(market, addSignal(open, score, now), open.version);
      caseId = open.id;
    }
  }
  await deps.store.insertSignal(market, {
    id: deps.ids.next(),
    courierId,
    kind: finding.kind,
    mode,
    score,
    deliveryId: finding.deliveryId ?? null,
    subject: finding.subject,
    evidence: finding.evidence,
    detectedAt: now,
    caseId,
  });
  return mode;
}
