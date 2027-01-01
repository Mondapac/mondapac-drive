'use client';

import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type { Campaign, ListTab } from './model.ts';
import { BudgetBar, ScheduleText, StatusBadge } from './parts.tsx';

/** Columns a tablet-wide table leaves out (the campaign page shows them); cards keep them. */
const WIDE_ONLY: ReadonlySet<string> = new Set(['areas', 'couriers']);

const HEADINGS = [
  'name',
  'kind',
  'areas',
  'schedule',
  'budget',
  'awards',
  'couriers',
  'status',
] as const;

export function CampaignsTable({
  campaigns,
  tab,
}: {
  readonly campaigns: readonly Campaign[];
  readonly tab: ListTab;
}) {
  const t = useTranslations('incentives');
  if (campaigns.length === 0) {
    return (
      <EmptyState
        icon="wallet"
        size="card"
        title={t(`empty.${tab}.title`)}
        body={t(`empty.${tab}.body`)}
      />
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <thead className={CARD_TABLE.head}>
          <tr>
            {HEADINGS.map((id) => (
              <th
                key={id}
                scope="col"
                className={`px-4 py-2 text-start font-medium ${WIDE_ONLY.has(id) ? 'lg:max-xl:hidden' : ''}`}
              >
                {t(`column.${id}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {campaigns.map((campaign) => (
            <tr key={campaign.id} className={CARD_TABLE.row}>
              <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                <a className="text-link underline" href={`/incentives/${campaign.id}`}>
                  {campaign.name}
                </a>
              </th>
              <td data-label={t('column.kind')} className={CARD_TABLE.labelled}>
                {t(`kind.${campaign.rule.kind}`)}
              </td>
              <td
                data-label={t('column.areas')}
                className={`${CARD_TABLE.labelled} lg:max-xl:hidden`}
              >
                {campaign.areas.length === 0 ? t('all-areas') : campaign.areas.join(', ')}
              </td>
              <td data-label={t('column.schedule')} className={CARD_TABLE.labelled}>
                <ScheduleText schedule={campaign.schedule} />
              </td>
              <td data-label={t('column.budget')} className={CARD_TABLE.labelled}>
                <BudgetBar campaign={campaign} />
              </td>
              <td data-label={t('column.awards')} className={`${CARD_TABLE.labelled} tabular-nums`}>
                {campaign.awards}
              </td>
              <td
                data-label={t('column.couriers')}
                className={`${CARD_TABLE.labelled} tabular-nums lg:max-xl:hidden`}
              >
                {campaign.couriers}
              </td>
              <td data-label={t('column.status')} className={CARD_TABLE.labelled}>
                <StatusBadge status={campaign.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
