import { Badge, type BadgeTone } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import type { RowTag } from './presence.ts';

const TONE: Readonly<Record<RowTag, BadgeTone>> = {
  idle: 'success',
  busy: 'info',
  paused: 'attention',
  offline: 'neutral',
  applicant: 'info',
  suspended: 'attention',
  offboarded: 'neutral',
};

/** The status tag of a courier (Idle, Busy, Paused, Offline, Applicant, ...), words never colour alone. */
export async function RowTagBadge({ tag }: { readonly tag: RowTag }) {
  const t = await getTranslations('roster.tag');
  return <Badge tone={TONE[tag]}>{t(tag)}</Badge>;
}
