// The integrity API as the panel reads it (apps/api/src/modules/integrity/contracts/http.ts).
// Evidence is numbers and codes only; an admin decides every action (handoff 99).

export const INTEGRITY_PERMISSION = {
  caseView: 'integrity.case.view',
  caseDecide: 'integrity.case.decide',
} as const;

export const DECISIONS = ['warn', 'require-photo', 'suspend', 'dismiss'] as const;
export type Decision = (typeof DECISIONS)[number];

export const SIGNAL_KINDS = [
  'mock-location',
  'device-tampered',
  'impossible-speed',
  'far-drop-off',
  'no-stop',
  'shared-device',
  'account-sharing',
  'boost-abuse',
  'tip-abuse',
  'repeated-not-delivered',
] as const;

export interface CaseSummary {
  readonly caseId: string;
  readonly courierId: string;
  readonly status: 'open' | 'decided';
  readonly score: number;
  readonly high: boolean;
  readonly signalCount: number;
  readonly openedAt: string;
  readonly lastSignalAt: string;
  readonly decision: Decision | null;
  readonly decidedAt: string | null;
  readonly photoProofUntil: string | null;
}

export interface SignalView {
  readonly signalId: string;
  readonly courierId: string;
  readonly kind: string;
  readonly mode: 'shadow' | 'on';
  readonly score: number;
  readonly deliveryId: string | null;
  readonly evidence: Readonly<Record<string, number | string | boolean>>;
  readonly detectedAt: string;
}

export interface CaseDetail extends CaseSummary {
  readonly reason: string | null;
  readonly decidedBy: string | null;
  readonly signals: readonly SignalView[];
}

export interface SignalTuning {
  readonly days: number;
  readonly counts: readonly {
    readonly kind: string;
    readonly mode: 'shadow' | 'on';
    readonly count: number;
  }[];
  readonly shadow: readonly SignalView[];
}

export const TABS = ['open', 'decided', 'tuning'] as const;
export type Tab = (typeof TABS)[number];

/** The tab a `?tab=` value names; anything else is the open queue. */
export function tabOf(value: string | string[] | undefined): Tab {
  return typeof value === 'string' && (TABS as readonly string[]).includes(value)
    ? (value as Tab)
    : 'open';
}

/** A known signal kind, so its label key exists; anything else shows as "other". */
export function signalLabelKey(kind: string): string {
  return (SIGNAL_KINDS as readonly string[]).includes(kind)
    ? `integrity.signal.${kind}`
    : 'integrity.signal.other';
}

const EVIDENCE_KEY = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/u;

/**
 * The evidence of a signal as label and text pairs, in a stable order. Only short names and
 * plain values: anything else from the API is left out, never rendered raw.
 */
export function evidenceRows(
  evidence: Readonly<Record<string, unknown>>,
): readonly { readonly key: string; readonly value: string }[] {
  return Object.entries(evidence)
    .filter(([key]) => EVIDENCE_KEY.test(key))
    .flatMap(([key, value]) => {
      if (typeof value === 'number' && Number.isFinite(value)) {
        return [{ key, value: String(Math.round(value * 100) / 100) }];
      }
      if (typeof value === 'boolean') return [{ key, value: value ? 'yes' : 'no' }];
      if (typeof value === 'string' && value.length <= 80) return [{ key, value }];
      return [];
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}
