'use client';

import { Badge } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useMemo, type ReactNode } from 'react';

const LowConfidence = createContext<ReadonlySet<string>>(new Set());

export function LowConfidenceProvider({
  ids,
  children,
}: {
  readonly ids: readonly string[];
  readonly children: ReactNode;
}) {
  const set = useMemo(() => new Set(ids), [ids]);
  return <LowConfidence value={set}>{children}</LowConfidence>;
}

/** "Check address" on a dispatch board job whose pickup or drop-off is low confidence. */
export function CheckAddressBadge({ deliveryId }: { readonly deliveryId: string }) {
  const t = useTranslations('places.check');
  if (!useContext(LowConfidence).has(deliveryId)) return null;
  return (
    <span className="flex">
      <Badge tone="attention">{t('badge')}</Badge>
    </span>
  );
}
