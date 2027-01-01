'use client';

import { Card } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type { TierOverview } from './model.ts';

/** The tier levels and how many couriers are at each now. Completed deliveries only. */
export function TiersCard({ tiers }: { readonly tiers: TierOverview }) {
  const t = useTranslations('incentives');
  const name = (code: string) => (t.has(`tier.${code}`) ? t(`tier.${code}`) : code);
  return (
    <Card title={t('tiers.title')}>
      <p className="text-sm text-fg-muted">
        {tiers.enabled ? t('tiers.intro', { days: tiers.windowDays }) : t('tiers.off')}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-start text-sm">
          <thead className="text-fg-muted">
            <tr>
              <th scope="col" className="py-2 text-start font-medium">
                {t('tiers.level')}
              </th>
              <th scope="col" className="px-4 py-2 text-end font-medium">
                {t('tiers.min')}
              </th>
              <th scope="col" className="px-4 py-2 text-end font-medium">
                {t('tiers.early')}
              </th>
              <th scope="col" className="py-2 text-end font-medium">
                {t('tiers.couriers')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-row">
            {tiers.levels.map((level) => (
              <tr key={level.code}>
                <th scope="row" className="py-2 text-start font-medium">
                  {name(level.code)}
                </th>
                <td className="px-4 py-2 text-end tabular-nums">{level.minDeliveries}</td>
                <td className="px-4 py-2 text-end tabular-nums">
                  {t('tiers.minutes', { count: level.earlyBookingMinutes })}
                </td>
                <td className="py-2 text-end tabular-nums">{level.couriers}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
