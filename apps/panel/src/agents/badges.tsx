import { Badge, type BadgeTone } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type {
  AgentStatus,
  CodeStatus,
  FlagStatus,
  PayoutAccountStatus,
  ReferralStatus,
  StatementStatus,
} from './types.ts';

const AGENT: Readonly<Record<AgentStatus, BadgeTone>> = {
  active: 'success',
  suspended: 'critical',
};
const STATEMENT: Readonly<Record<StatementStatus, BadgeTone>> = {
  accrued: 'neutral',
  approved: 'info',
  paid: 'success',
};
const CODE: Readonly<Record<CodeStatus, BadgeTone>> = {
  issued: 'info',
  redeemed: 'success',
  revoked: 'neutral',
  expired: 'neutral',
};
const REFERRAL: Readonly<Record<ReferralStatus, BadgeTone>> = {
  counting: 'info',
  earning: 'success',
  finished: 'neutral',
  ended: 'neutral',
};
const PAYOUT: Readonly<Record<PayoutAccountStatus, BadgeTone>> = {
  none: 'neutral',
  pending: 'attention',
  ready: 'success',
};
const FLAG: Readonly<Record<FlagStatus, BadgeTone>> = {
  open: 'critical',
  acknowledged: 'attention',
  resolved: 'success',
};

/** A status in words (a plain component, so server and client trees can both hold it) with its tone; a status the panel does not know shows neutral, as sent. */
export function StatusBadge({
  kind,
  status,
}: {
  readonly kind: 'agent' | 'statement' | 'code' | 'flag' | 'referral' | 'payout';
  readonly status: string;
}) {
  const t = useTranslations('agents');
  const tones: Readonly<Record<string, BadgeTone>> = {
    agent: AGENT,
    statement: STATEMENT,
    code: CODE,
    flag: FLAG,
    referral: REFERRAL,
    payout: PAYOUT,
  }[kind];
  const key = `status.${kind}.${status}`;
  return <Badge tone={tones[status] ?? 'neutral'}>{t.has(key) ? t(key) : status}</Badge>;
}
