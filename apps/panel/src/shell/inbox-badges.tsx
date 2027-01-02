'use client';

import { useSetNavBadge } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import type { InboxCounts } from './inbox-counts.ts';

/** Sources whose waiting items are urgent: their pill is red. */
const CRITICAL = new Set(['deliveries-attention', 'dead-webhooks', 'safety-alerts']);

/**
 * Hands the server's Inbox counts to the menu's badges (`NavItem.badgeSource`). Draws nothing; a
 * count of 0, or a list that could not be read, shows no pill.
 */
export function InboxBadges({ counts }: { readonly counts: InboxCounts }) {
  const setBadge = useSetNavBadge();
  const t = useTranslations('nav.badge');
  useEffect(() => {
    for (const [source, value] of Object.entries(counts)) {
      const count = value.hasMore ? Math.max(value.count, 100) : value.count;
      setBadge(
        source,
        count === 0
          ? null
          : {
              count,
              tone: CRITICAL.has(source) ? 'critical' : 'info',
              label: t('waiting', { count }),
            },
      );
    }
  }, [counts, setBadge, t]);
  return null;
}
