import { getLocale, getTranslations } from 'next-intl/server';
import { ActionButton } from '../ops/action-button.tsx';
import { rowName } from '../ops/row-name.ts';
import { shortInstant } from '../shared/format.ts';
import { StatusBadge } from './badges.tsx';
import type { IssueFlag } from './types.ts';

/**
 * A thread's issue flags, open ones first. An admin who may reply takes an open flag
 * (acknowledged, assigned to them) and resolves it; an agent only reads them.
 */
export async function FlagsList({
  flags,
  canHandle,
  csrfToken,
  side = 'admin',
}: {
  readonly flags: readonly IssueFlag[];
  /** Who reads the list: a flag raised by the reader's own side says "you" / "the team". */
  readonly side?: 'admin' | 'agent';
  readonly canHandle: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  if (flags.length === 0) return <p className="text-fg-muted">{t('agents.flags.none')}</p>;
  const order = { open: 0, acknowledged: 1, resolved: 2 } as const;
  const rows = [...flags].sort(
    (a, b) =>
      (order[a.status] ?? 3) - (order[b.status] ?? 3) || b.raisedAt.localeCompare(a.raisedAt),
  );
  return (
    <ul className="flex flex-col divide-y divide-line-row rounded-lg border border-line bg-surface">
      {rows.map((flag) => (
        <li key={flag.flagId} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="break-words font-medium">{flag.title}</span>
            <span className="text-xs text-fg-muted">
              {t('agents.flags.raised', {
                by: t(`agents.flags.by.${side}-${flag.raisedBy}`),
                when: shortInstant(flag.raisedAt, locale),
              })}
            </span>
          </div>
          <StatusBadge kind="flag" status={flag.status} />
          {canHandle && flag.status === 'open' ? (
            <ActionButton
              label={t('agents.flags.acknowledge.button')}
              name={rowName(t, t('agents.flags.acknowledge.button'), flag.title)}
              path={`agents/admin/flags/${flag.flagId}/acknowledge`}
              csrfToken={csrfToken}
              done={t('agents.flags.acknowledge.done')}
              errorScope="agents"
            />
          ) : null}
          {canHandle && flag.status !== 'resolved' ? (
            <ActionButton
              label={t('agents.flags.resolve.button')}
              name={rowName(t, t('agents.flags.resolve.button'), flag.title)}
              path={`agents/admin/flags/${flag.flagId}/resolve`}
              csrfToken={csrfToken}
              done={t('agents.flags.resolve.done')}
              confirm={{
                title: t('agents.flags.resolve.title'),
                body: t('agents.flags.resolve.body', { title: flag.title }),
                action: t('agents.flags.resolve.button'),
                keep: t('agents.keep'),
              }}
              errorScope="agents"
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
