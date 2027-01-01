'use client';

import {
  Banner,
  Button,
  Card,
  CheckboxRow,
  LinkButton,
  Select,
  TextField,
} from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { exponentOf } from '../ops/money.ts';
import { scaledText } from '../settings/units.ts';
import {
  RULE_FIELDS,
  buildCampaign,
  moneyText,
  ruleDefaults,
  weekdayText,
  type Campaign,
  type CampaignKind,
  type Draft,
  type FieldProblem,
  type FormSettings,
} from './model.ts';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** A new campaign. It lands as pending: a second admin approves it before anyone can earn it. */
export function NewCampaignForm({
  settings,
  currency,
  today,
  csrfToken,
}: {
  readonly settings: FormSettings;
  readonly currency: string;
  readonly today: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('incentives');
  const tAll = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => ({
    name: '',
    kind: settings.kinds[0] ?? 'peak',
    rule: ruleDefaults(settings, currency),
    from: today,
    to: today,
    dailyFrom: '',
    dailyTo: '',
    weekdays: [],
    areas: [],
    budget: '',
  }));
  const [problems, setProblems] = useState<Readonly<Record<string, FieldProblem>>>({});
  const [failure, setFailure] = useState<{ text: string; codes: readonly string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const major = (minor: number) => scaledText(minor, exponentOf(currency));

  function problemText(key: string): string | undefined {
    const problem = problems[key];
    if (problem === undefined) return undefined;
    const bound = key === 'budget' ? null : settings.bounds[key];
    const max = key === 'budget' ? settings.maxCampaignBudget : (bound?.max ?? null);
    return t(`form.problem.${problem}`, {
      min: bound?.min ?? 1,
      max:
        problem === 'amount-max'
          ? moneyText(String(max), currency, locale)
          : problem === 'days-max'
            ? String(settings.maxCampaignDays)
            : String(max ?? '-'),
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const built = buildCampaign(draft, settings, currency);
    setFailure(null);
    if (!built.ok) {
      setProblems(built.problems);
      return;
    }
    setProblems({});
    inFlight.current = true;
    setSaving(true);
    const result = await callApi<Campaign>(
      'POST',
      'incentives/admin/campaigns',
      built.campaign,
      csrfToken,
    );
    if (result.ok) {
      router.push(`/incentives/${result.body.id}`);
      return;
    }
    inFlight.current = false;
    setSaving(false);
    const { code, details } = result.failure;
    const fields = (details?.fields ?? []).map((field) => `${field.path}: ${field.code}`);
    // A broken campaign rule has its own code: show it beside the general sentence.
    const rule = code.startsWith('incentives.campaign.') && !tAll.has(`incentives.error.${code}`);
    setFailure({
      text: rule ? t('form.rule-refused') : messageFor(tAll, code, 'incentives'),
      codes: rule ? [code, ...fields] : fields,
    });
  }

  const toggle = <T,>(list: readonly T[], item: T): T[] =>
    list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];

  return (
    <form
      method="post"
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex max-w-3xl flex-col gap-4"
    >
      {failure === null ? null : (
        <Banner tone="critical" title={failure.text}>
          {failure.codes.length === 0 ? null : (
            <ul className="list-disc ps-5">
              {failure.codes.map((code) => (
                <li key={code}>
                  <code dir="ltr">{code}</code>
                </li>
              ))}
            </ul>
          )}
        </Banner>
      )}
      <Card title={t('form.what')}>
        <TextField
          label={t('form.name')}
          help={t('form.name-help')}
          maxLength={60}
          value={draft.name}
          error={problemText('name')}
          onChange={(event) => set({ name: event.target.value })}
        />
        <Select
          label={t('form.kind')}
          help={t(`kind-help.${draft.kind}`)}
          value={draft.kind}
          onChange={(event) => {
            setProblems({});
            set({ kind: event.target.value as CampaignKind });
          }}
          options={settings.kinds.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {RULE_FIELDS[draft.kind].map((field) => {
            const key = `${draft.kind}.${field.id}`;
            const bound = settings.bounds[key];
            const label = t(`form.field.${field.id}`);
            const max = bound?.max ?? null;
            return (
              <TextField
                key={key}
                label={field.money ? t('form.money-label', { label, currency }) : label}
                {...(max === null
                  ? {}
                  : {
                      help: field.money
                        ? t('form.up-to', { max: moneyText(String(max), currency, locale) })
                        : t('form.between', { min: bound?.min ?? 1, max }),
                    })}
                inputMode={field.money && exponentOf(currency) > 0 ? 'decimal' : 'numeric'}
                value={draft.rule[key] ?? ''}
                error={problemText(key)}
                onChange={(event) => set({ rule: { ...draft.rule, [key]: event.target.value } })}
              />
            );
          })}
        </div>
      </Card>
      <Card title={t('form.when')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            type="date"
            label={t('form.from')}
            min={today}
            value={draft.from}
            error={problemText('from')}
            onChange={(event) => set({ from: event.target.value })}
          />
          <TextField
            type="date"
            label={t('form.to')}
            min={draft.from || today}
            value={draft.to}
            error={problemText('to')}
            onChange={(event) => set({ to: event.target.value })}
          />
          <TextField
            type="time"
            label={t('form.daily-from')}
            value={draft.dailyFrom}
            onChange={(event) => set({ dailyFrom: event.target.value })}
          />
          <TextField
            type="time"
            label={t('form.daily-to')}
            value={draft.dailyTo}
            error={problemText('dailyTo')}
            onChange={(event) => set({ dailyTo: event.target.value })}
          />
        </div>
        <p className="text-sm text-fg-muted">{t('form.daily-help')}</p>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-fg">{t('form.weekdays')}</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((day) => (
              <button
                key={day}
                type="button"
                aria-pressed={draft.weekdays.includes(day)}
                onClick={() => set({ weekdays: toggle(draft.weekdays, day) })}
                className="min-h-11 rounded-full border border-line-input px-4 text-sm text-fg focus-visible:outline-2 focus-visible:outline-focus aria-pressed:border-accent aria-pressed:bg-info-bg aria-pressed:font-semibold aria-pressed:text-info-fg"
              >
                {weekdayText(day, locale)}
              </button>
            ))}
          </div>
          <p className="text-sm text-fg-muted">{t('form.weekdays-help')}</p>
        </fieldset>
      </Card>
      <Card title={t('form.where')}>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm text-fg-muted">{t('form.areas-help')}</legend>
          {settings.areas.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('form.no-areas')}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-3">
              {settings.areas.map((code) => (
                <CheckboxRow
                  key={code}
                  label={code}
                  checked={draft.areas.includes(code)}
                  onChange={() => set({ areas: toggle(draft.areas, code) })}
                />
              ))}
            </div>
          )}
        </fieldset>
      </Card>
      <Card title={t('form.budget-title')}>
        <TextField
          label={t('form.money-label', { label: t('form.budget'), currency })}
          help={
            settings.maxCampaignBudget === null
              ? t('form.budget-help')
              : `${t('form.budget-help')} ${t('form.up-to', {
                  max: moneyText(String(settings.maxCampaignBudget), currency, locale),
                })}`
          }
          inputMode={exponentOf(currency) > 0 ? 'decimal' : 'numeric'}
          placeholder={settings.maxCampaignBudget === null ? '' : major(0)}
          value={draft.budget}
          error={problemText('budget')}
          onChange={(event) => set({ budget: event.target.value })}
        />
      </Card>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="me-auto text-sm text-fg-muted">{t('form.second-admin')}</span>
        <LinkButton href="/incentives" variant="secondary">
          {t('form.back')}
        </LinkButton>
        <Button type="submit" loading={saving}>
          {t('form.submit')}
        </Button>
      </div>
    </form>
  );
}
