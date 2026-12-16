import { Button, Icon, LinkButton, LoadError, Select, Tabs, TextField } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { BulkActions } from './bulk-actions.tsx';
import { ColumnPicker } from './column-picker.tsx';
import { OPTIONAL_COLUMNS, type ColumnId } from './columns.ts';
import { DeliveriesTable } from './deliveries-table.tsx';
import { SavedFiltersMenu } from './saved-filters-menu.tsx';
import {
  sortsOf,
  activeSearch,
  exportHref,
  LIST_TAB_IDS,
  listHref,
  orderOf,
  statusesOf,
  tabCount,
  type ListFilter,
  type SearchField,
} from './filters.ts';
import type { ListPage } from './list-page.ts';
import { shortId } from './names.ts';
import type { DeliveryCounts } from './types.ts';

const LINK = 'inline-flex min-h-12 items-center font-medium text-link underline';

/** A search field kept as a hidden input, so one form changes the others only when asked. */
function Kept({ name, value }: { readonly name: string; readonly value: string | null }) {
  return value === null ? null : <input type="hidden" name={name} value={value} />;
}

/**
 * The delivery list as the owner's mockup shows it: tabs with counts, a search box (number,
 * reference, last digits of the recipient's phone, suburb or address), a filter panel (seller,
 * courier, booked days, scheduled day, status) with a chip per filter that removes it, the CSV
 * export of the same filter, and the table. Everything lives in the URL: a GET form, no script.
 */
export async function DeliveryListView({
  filter,
  page,
  counts,
  couriers,
  merchants,
  zone,
  saved,
  columns,
  bulk,
}: {
  /** The optional columns this browser shows (column picker). */
  readonly columns?: ReadonlySet<ColumnId>;
  /** Bulk actions: absent hides the row checkboxes. */
  readonly bulk?: {
    readonly canAssign: boolean;
    readonly couriers: readonly { readonly accountId: string; readonly name: string }[];
    readonly csrfToken: string;
  };
  /** Where saved filters are kept (this browser, per Market and account). */
  readonly saved?: { readonly market: string; readonly accountId: string };
  readonly filter: ListFilter;
  readonly page: Exclude<ListPage, { readonly kind: 'signed-out' }>;
  readonly counts: DeliveryCounts | null;
  readonly couriers: ReadonlyMap<string, string>;
  readonly merchants: ReadonlyMap<string, string>;
  readonly zone: string;
}) {
  const t = await getTranslations();
  const active = activeSearch(filter);
  const chipValue = (field: SearchField): string => {
    const value = filter[field] as string;
    return field === 'courierId' ? (couriers.get(value) ?? shortId(value)) : value;
  };
  const { merchantId } = filter;
  const filtersOpen = filter.status !== null || active.some((field) => field !== 'q');
  return (
    <>
      <div className="mb-4">
        <Tabs
          label={t('deliveries.filter.label')}
          activeId={filter.show}
          items={LIST_TAB_IDS.map((id) => ({
            id,
            href: listHref({ ...filter, show: id, status: null, before: null }),
            label:
              counts === null
                ? t(`deliveries.filter.${id}`)
                : t('deliveries.filter.with-count', {
                    label: t(`deliveries.filter.${id}`),
                    count: tabCount(id, counts),
                  }),
          }))}
        />
      </div>
      <form method="get" action="/deliveries" role="search" className="mb-3 flex flex-col gap-3">
        <Kept name="show" value={filter.show === 'all' ? null : filter.show} />
        <Kept name="merchant" value={merchantId} />
        <Kept name="order" value={orderOf(filter)} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:flex-1">
            <TextField
              name="q"
              type="search"
              label={t('deliveries.search.label')}
              help={t('deliveries.search.help')}
              defaultValue={filter.q ?? ''}
              maxLength={100}
              autoComplete="off"
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="primary">
              {t('deliveries.search.submit')}
            </Button>
            <LinkButton variant="secondary" className="gap-2" href={exportHref(filter)} download>
              <Icon name="file-text" />
              {t('deliveries.export.button')}
            </LinkButton>
          </div>
        </div>
        <details
          className="rounded-lg border border-line bg-surface p-4 open:pb-4"
          open={filtersOpen}
        >
          <summary className="flex min-h-12 cursor-pointer items-center font-medium">
            {t('deliveries.search.filters')}
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <TextField
              name="seller"
              label={t('deliveries.search.seller')}
              defaultValue={filter.seller ?? ''}
              maxLength={120}
              autoComplete="off"
            />
            <Select
              name="courier"
              label={t('deliveries.search.courier')}
              placeholder={t('deliveries.search.any-courier')}
              defaultValue={filter.courierId ?? ''}
              options={[...couriers.entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .map(([value, label]) => ({ value, label }))}
            />
            <Select
              name="status"
              label={t('deliveries.filter.status')}
              placeholder={t('deliveries.filter.any-status')}
              defaultValue={filter.status ?? ''}
              options={statusesOf(filter.show).map((status) => ({
                value: status,
                label: t(`deliveries.status.${status}`),
              }))}
            />
            <TextField
              name="from"
              type="date"
              label={t('deliveries.search.booked-from')}
              defaultValue={filter.bookedFrom ?? ''}
            />
            <TextField
              name="to"
              type="date"
              label={t('deliveries.search.booked-to')}
              defaultValue={filter.bookedTo ?? ''}
            />
            <TextField
              name="on"
              type="date"
              label={t('deliveries.search.scheduled-on')}
              help={t('deliveries.search.zone-help')}
              defaultValue={filter.scheduledOn ?? ''}
            />
          </div>
          <div className="mt-4">
            <Button type="submit" variant="secondary">
              {t('deliveries.filter.apply')}
            </Button>
          </div>
        </details>
      </form>
      {active.length > 0 || filter.status !== null || merchantId !== null ? (
        <ul
          className="mb-4 flex flex-wrap items-center gap-2"
          aria-label={t('deliveries.chips.label')}
        >
          {filter.status === null ? null : (
            <li>
              <a
                className="inline-flex min-h-10 items-center gap-1 rounded-full border border-line bg-muted px-3 text-sm"
                href={listHref({ ...filter, status: null, before: null })}
                aria-label={t('deliveries.chips.remove', {
                  name: t('deliveries.filter.status'),
                  value: t(`deliveries.status.${filter.status}`),
                })}
              >
                {t('deliveries.filter.status')}: {t(`deliveries.status.${filter.status}`)}
                <Icon name="x" />
              </a>
            </li>
          )}
          {active.map((field) => (
            <li key={field}>
              <a
                className="inline-flex min-h-10 items-center gap-1 rounded-full border border-line bg-muted px-3 text-sm"
                href={listHref({ ...filter, [field]: null, before: null })}
                aria-label={t('deliveries.chips.remove', {
                  name: t(`deliveries.chips.${field}`),
                  value: chipValue(field),
                })}
              >
                <span>
                  {t(`deliveries.chips.${field}`)}:{' '}
                  <span className="break-all">{chipValue(field)}</span>
                </span>
                <Icon name="x" />
              </a>
            </li>
          ))}
          {merchantId === null ? null : (
            <li>
              <a
                className="inline-flex min-h-10 items-center gap-1 rounded-full border border-line bg-muted px-3 text-sm"
                href={listHref({ ...filter, merchantId: null, before: null })}
              >
                {t('deliveries.filter.merchant', {
                  name: merchants.get(merchantId) ?? shortId(merchantId),
                })}
                <Icon name="x" />
              </a>
            </li>
          )}
          <li>
            <a className={LINK} href={listHref({ show: filter.show })}>
              {t('deliveries.chips.clear')}
            </a>
          </li>
        </ul>
      ) : null}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        {saved === undefined ? null : (
          <SavedFiltersMenu
            market={saved.market}
            accountId={saved.accountId}
            current={listHref({ ...filter, before: null })}
          />
        )}
        {columns === undefined ? null : (
          <div className="ms-auto">
            <ColumnPicker shown={OPTIONAL_COLUMNS.filter((id) => columns.has(id))} />
          </div>
        )}
      </div>
      {filter.show === 'attention' ? (
        <p className="mb-4 text-sm text-fg-muted">{t('deliveries.filter.attention-help')}</p>
      ) : null}
      {page.kind === 'ok' ? (
        <>
          {bulk === undefined || page.items.length === 0 ? null : (
            <BulkActions
              couriers={bulk.couriers}
              canAssign={bulk.canAssign}
              exportHref={exportHref(filter)}
              csrfToken={bulk.csrfToken}
            />
          )}
          <DeliveriesTable
            items={page.items}
            couriers={couriers}
            zone={zone}
            sort={sortsOf(filter)}
            {...(columns === undefined ? {} : { columns })}
            selectable={bulk !== undefined}
          />
          <p className="mt-4 flex gap-4">
            {filter.before === null ? null : (
              <a className={LINK} href={listHref({ ...filter, before: null })}>
                {t('deliveries.first-page')}
              </a>
            )}
            {page.next === null ? null : (
              <a className={LINK} href={listHref({ ...filter, before: page.next })}>
                {t('deliveries.next-page')}
              </a>
            )}
          </p>
        </>
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      )}
    </>
  );
}
