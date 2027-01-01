'use client';

import { Banner, Button, Card, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import {
  BoundaryEditor,
  boundaryValue,
  cornersFrom,
  type BoundaryMap,
  type Corner,
} from './boundary-editor.tsx';
import { HoursEditor, hoursFrom, hoursValue, type HoursState } from './hours-editor.tsx';
import { WindowsEditor, windowsFrom, windowsValue, type WindowRow } from './windows-editor.tsx';
import {
  HolidaysEditor,
  PeakWindowsEditor,
  holidaysFrom,
  holidaysValue,
  peakWindowsFrom,
  peakWindowsValue,
  type HolidayDate,
  type PeakWindow,
} from './surcharge-editors.tsx';
import {
  FORECAST_EVENTS_PATH,
  ForecastEventsEditor,
  forecastEventsFrom,
  forecastEventsValue,
  type ForecastEvent,
} from '../forecast/events-editor.tsx';
import {
  CourierRulesEditor,
  DOCUMENTS_PATH,
  VEHICLE_TYPES_PATH,
  courierRulesFrom,
  courierRulesValue,
  type CourierRules,
} from './courier-rules-editor.tsx';
import {
  AreaModesEditor,
  ColdChainEditor,
  DeclineReasonsEditor,
  EscalationEditor,
  EtaEditor,
  ModeWindowsEditor,
} from './smart-editors.tsx';
import {
  SMART_IDS,
  SMART_PATHS,
  sameValue,
  smartFrom,
  smartValue,
  type SmartState,
} from './smart-state.ts';
import {
  SCANNING_PATHS,
  ScanOverridesEditor,
  overridesFrom,
  overridesValue,
  type ScanOverrides,
} from './scanning-editor.tsx';
import {
  CategoriesEditor,
  MethodsEditor,
  RETURNS_VERIFICATION_PATHS,
  ReturnTypesEditor,
  categoriesFrom,
  methodsFrom,
  returnTypesFrom,
  sortedMethods,
  sortedRows,
} from './returns-verification-editor.tsx';
import { SmsTranslationsEditor } from './sms-translations-editor.tsx';
import {
  TRANSLATIONS_PATH,
  translationsFrom,
  translationsValue,
  type TranslationRow,
} from './sms-translations.ts';
import { AiEditor, type AiRouteOption } from './ai-editor.tsx';
import { AI_PATHS, aiFrom, aiValue, type AiState } from './ai-state.ts';
import { cardsOf, type FieldSpec } from './pages.ts';
import { QuotePreview } from './quote-preview.tsx';
import type { SectionPage, SettingChange } from './types.ts';
import { displayOf, valueOf } from './units.ts';

type Shown = Readonly<Record<string, string | boolean>>;
type When = 'now' | 'tomorrow' | 'pick';

const HOURS_PATH = 'delivery.operatingHours';
const WINDOWS_PATH = 'dispatch.planner.windows';
const PEAK_PATH = 'delivery.surcharges.peak.windows';
const HOLIDAYS_PATH = 'delivery.surcharges.holiday.dates';
const AREA_HOURS = /^delivery\.areaHours\.([a-z0-9-]+)$/u;
const BOUNDARY = /^areas\.([a-z0-9-]+)\.boundary$/u;
const BOUNDARIES = 'boundaries';

type Boundaries = Readonly<Record<string, readonly Corner[]>>;
type AreaHours = Readonly<Record<string, HoursState>>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * One settings page's form: its fields as the values in force, each with the file's default
 * beside it; when the change starts (now, tomorrow at midnight or a chosen time, in the
 * Market's zone); an optional note. Saving sends only the fields that differ from the
 * defaults (none: back to the defaults). A price change goes to a second admin. The API checks
 * every value by the Market's rules and answers the issues, shown above the form.
 */
export function SettingsForm({
  page,
  canEdit,
  csrfToken,
  tomorrowLocal,
  map = null,
  aiFamilies = [],
  aiRoutes = [],
  merchants = {},
}: {
  /** Settings > Scanning: merchant names by id, for the per-merchant overrides. */
  readonly merchants?: Readonly<Record<string, string>>;
  /** Settings > AI: the approved catalogue's model families. */
  readonly aiFamilies?: readonly string[];
  /** Settings > AI: the approved catalogue's routes, with where each processes data. */
  readonly aiRoutes?: readonly AiRouteOption[];
  /** The base map for drawing service area boundaries; null when the panel has none. */
  readonly map?: BoundaryMap | null;
  readonly page: SectionPage;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  /** Tomorrow at 00:00 in the Market's zone, as `YYYY-MM-DDTHH:MM`. */
  readonly tomorrowLocal: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const formId = useId();
  const { currency } = page.context;
  const postcodes = useMemo(
    () => new Map(page.context.areas.map((area) => [area.code, area.postcodes])),
    [page.context.areas],
  );
  const cards = useMemo(
    () => cardsOf(page.section, page.leaves, postcodes),
    [page.section, page.leaves, postcodes],
  );
  const specs = useMemo(() => cards.flatMap((card) => card.fields), [cards]);
  const leafOf = (path: string) => page.leaves.find((leaf) => leaf.path === path);
  const hoursLeaf = leafOf(HOURS_PATH);
  const windowsLeaf = leafOf(WINDOWS_PATH);
  const peakLeaf = leafOf(PEAK_PATH);
  const holidaysLeaf = leafOf(HOLIDAYS_PATH);
  const eventsLeaf = leafOf(FORECAST_EVENTS_PATH);
  const translationsLeaf = leafOf(TRANSLATIONS_PATH);
  const areaHoursLeaves = page.leaves.filter((leaf) => AREA_HOURS.test(leaf.path));
  const areaHoursOf = (pick: 'value' | 'defaultValue'): AreaHours =>
    Object.fromEntries(areaHoursLeaves.map((leaf) => [leaf.path, hoursFrom(leaf[pick])]));
  const boundaryLeaves = page.leaves.filter((leaf) => BOUNDARY.test(leaf.path));
  const typesLeaf = leafOf(VEHICLE_TYPES_PATH);
  const documentsLeaf = leafOf(DOCUMENTS_PATH);
  const rulesLeaves = typesLeaf !== undefined && documentsLeaf !== undefined;
  const rulesOf = (pick: 'value' | 'defaultValue'): CourierRules =>
    courierRulesFrom(
      { vehicleTypes: typesLeaf?.[pick], documents: documentsLeaf?.[pick] },
      { vehicleTypes: typesLeaf?.defaultValue, documents: documentsLeaf?.defaultValue },
    );
  const offeredTypes = [
    ...new Set([
      ...courierRulesFrom({ vehicleTypes: typesLeaf?.defaultValue }, null).vehicleTypes,
      ...courierRulesFrom({ vehicleTypes: typesLeaf?.value }, null).vehicleTypes,
    ]),
  ];
  const scanningLeaves = page.leaves.filter((leaf) =>
    Object.values<string>(SCANNING_PATHS).includes(leaf.path),
  );
  const scanningOf = (pick: 'value' | 'defaultValue'): Readonly<Record<string, ScanOverrides>> =>
    Object.fromEntries(scanningLeaves.map((leaf) => [leaf.path, overridesFrom(leaf[pick])]));
  // Package 102: return types, item categories and ID check methods.
  const rvPaths: readonly string[] = Object.values(RETURNS_VERIFICATION_PATHS);
  const rvLeaves = page.leaves.filter((leaf) => rvPaths.includes(leaf.path));
  const rvValue = (path: string, raw: unknown): unknown =>
    path === RETURNS_VERIFICATION_PATHS.types
      ? sortedRows(returnTypesFrom(raw))
      : path === RETURNS_VERIFICATION_PATHS.categories
        ? sortedRows(categoriesFrom(raw))
        : sortedMethods(methodsFrom(raw));
  const rvOf = (pick: 'value' | 'defaultValue'): Readonly<Record<string, unknown>> =>
    Object.fromEntries(rvLeaves.map((leaf) => [leaf.path, rvValue(leaf.path, leaf[pick])]));
  const smartLeaves = page.leaves.filter((leaf) => leaf.path in SMART_IDS);
  const aiPaths: readonly string[] = Object.values(AI_PATHS);
  const aiLeaves = page.leaves.filter((leaf) => aiPaths.includes(leaf.path));
  const aiOf = (pick: 'value' | 'defaultValue'): AiState => aiFrom((path) => leafOf(path)?.[pick]);
  const smartOf = (pick: 'value' | 'defaultValue'): SmartState =>
    smartFrom((path) => leafOf(path)?.[pick]);
  const areaCodes = page.context.areas.map((area) => area.code);
  const boundariesOf = (pick: 'value' | 'defaultValue'): Boundaries =>
    Object.fromEntries(
      boundaryLeaves.map((leaf) => [
        BOUNDARY.exec(leaf.path)?.[1] as string,
        cornersFrom(leaf[pick]),
      ]),
    );

  const initial = useMemo<Shown>(
    () =>
      Object.fromEntries(
        specs.map((spec) => [
          spec.path,
          displayOf(
            spec.unit,
            page.leaves.find((leaf) => leaf.path === spec.path)?.value,
            currency,
          ),
        ]),
      ),
    [specs, page.leaves, currency],
  );
  const [shown, setShown] = useState<Shown>(initial);
  const [hours, setHours] = useState<HoursState>(() => hoursFrom(hoursLeaf?.value));
  const [windows, setWindows] = useState<readonly WindowRow[]>(() =>
    windowsFrom(windowsLeaf?.value),
  );
  const [boundaries, setBoundaries] = useState<Boundaries>(() => boundariesOf('value'));
  const [peak, setPeak] = useState<readonly PeakWindow[]>(() => peakWindowsFrom(peakLeaf?.value));
  const [holidays, setHolidays] = useState<readonly HolidayDate[]>(() =>
    holidaysFrom(holidaysLeaf?.value),
  );
  const [events, setEvents] = useState<readonly ForecastEvent[]>(() =>
    forecastEventsFrom(eventsLeaf?.value),
  );
  const [areaHours, setAreaHours] = useState<AreaHours>(() => areaHoursOf('value'));
  const [translations, setTranslations] = useState<readonly TranslationRow[]>(() =>
    translationsFrom(translationsLeaf?.value),
  );
  const [rules, setRules] = useState<CourierRules>(() => rulesOf('value'));
  const [scanning, setScanning] = useState(() => scanningOf('value'));
  const [rv, setRv] = useState(() => rvOf('value'));
  const [smart, setSmart] = useState<SmartState>(() => smartOf('value'));
  const [ai, setAi] = useState<AiState>(() => aiOf('value'));
  const [when, setWhen] = useState<When>('now');
  const [picked, setPicked] = useState(tomorrowLocal);
  const [note, setNote] = useState('');
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [issues, setIssues] = useState<readonly string[]>([]);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const hoursDirty = hoursLeaf !== undefined && !same(hoursValue(hours), hoursLeaf.value);
  const windowsDirty = windowsLeaf !== undefined && !same(windows, windowsFrom(windowsLeaf.value));
  const boundariesDirty = !same(boundaries, boundariesOf('value'));
  const listsDirty =
    (peakLeaf !== undefined && !same(peak, peakWindowsFrom(peakLeaf.value))) ||
    (holidaysLeaf !== undefined && !same(holidays, holidaysFrom(holidaysLeaf.value))) ||
    (eventsLeaf !== undefined && !same(events, forecastEventsFrom(eventsLeaf.value))) ||
    (translationsLeaf !== undefined &&
      !same(translations, translationsFrom(translationsLeaf.value))) ||
    areaHoursLeaves.some(
      (leaf) => !same(hoursValue(areaHours[leaf.path] ?? hoursFrom(null)), leaf.value ?? null),
    );
  const rulesDirty =
    rulesLeaves && !same(courierRulesValue(rules), courierRulesValue(rulesOf('value')));
  const smartDirty = smartLeaves.some(
    (leaf) => !sameValue(smartValue(smart, leaf.path), leaf.value),
  );
  const aiDirty = aiLeaves.some(
    (leaf) => !same(aiValue(ai, leaf.path), aiValue(aiOf('value'), leaf.path)),
  );
  const scanningDirty = scanningLeaves.some(
    (leaf) =>
      !same(overridesValue(scanning[leaf.path] ?? {}), overridesValue(overridesFrom(leaf.value))),
  );
  const rvDirty = rvLeaves.some(
    (leaf) => !same(rvValue(leaf.path, rv[leaf.path]), rvValue(leaf.path, leaf.value)),
  );
  const dirty =
    rvDirty ||
    scanningDirty ||
    smartDirty ||
    aiDirty ||
    specs.some((spec) => shown[spec.path] !== initial[spec.path]) ||
    hoursDirty ||
    windowsDirty ||
    boundariesDirty ||
    listsDirty ||
    rulesDirty;
  const locked = !canEdit || page.pending !== null;

  function reset(): void {
    setShown(initial);
    setHours(hoursFrom(hoursLeaf?.value));
    setWindows(windowsFrom(windowsLeaf?.value));
    setBoundaries(boundariesOf('value'));
    setRules(rulesOf('value'));
    setScanning(scanningOf('value'));
    setRv(rvOf('value'));
    setSmart(smartOf('value'));
    setAi(aiOf('value'));
    setPeak(peakWindowsFrom(peakLeaf?.value));
    setHolidays(holidaysFrom(holidaysLeaf?.value));
    setEvents(forecastEventsFrom(eventsLeaf?.value));
    setAreaHours(areaHoursOf('value'));
    setTranslations(translationsFrom(translationsLeaf?.value));
    setWrong({});
    setProblem(null);
    setIssues([]);
  }

  function toDefaults(): void {
    setShown(
      Object.fromEntries(
        specs.map((spec) => [
          spec.path,
          displayOf(spec.unit, leafOf(spec.path)?.defaultValue, currency),
        ]),
      ),
    );
    setHours(hoursFrom(hoursLeaf?.defaultValue));
    setWindows(windowsFrom(windowsLeaf?.defaultValue));
    setBoundaries(boundariesOf('defaultValue'));
    setRules(rulesOf('defaultValue'));
    setScanning(scanningOf('defaultValue'));
    setRv(rvOf('defaultValue'));
    setSmart(smartOf('defaultValue'));
    setAi(aiOf('defaultValue'));
    setPeak(peakWindowsFrom(peakLeaf?.defaultValue));
    setHolidays(holidaysFrom(holidaysLeaf?.defaultValue));
    setEvents(forecastEventsFrom(eventsLeaf?.defaultValue));
    setAreaHours(areaHoursOf('defaultValue'));
    setTranslations(translationsFrom(translationsLeaf?.defaultValue));
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || locked) return;
    const bad: Record<string, string> = {};
    const values: Record<string, unknown> = {};
    for (const spec of specs) {
      const value = valueOf(spec.unit, shown[spec.path] ?? '', currency);
      if (value === null) {
        bad[spec.path] = t(`settings.unit-error.${spec.unit}`);
        continue;
      }
      if (!same(value, leafOf(spec.path)?.defaultValue)) values[spec.path] = value;
    }
    if (hoursLeaf !== undefined) {
      const value = hoursValue(hours);
      if (value === undefined) bad[HOURS_PATH] = t('settings.hours.error');
      else if (!same(value, hoursLeaf.defaultValue)) values[HOURS_PATH] = value;
    }
    if (windowsLeaf !== undefined) {
      const value = windowsValue(windows);
      if (value === undefined) bad[WINDOWS_PATH] = t('settings.windows.error');
      else if (!same(value, windowsLeaf.defaultValue)) values[WINDOWS_PATH] = value;
    }
    if (peakLeaf !== undefined) {
      const value = peakWindowsValue(peak);
      if (value === undefined) bad[PEAK_PATH] = t('settings.peak.error');
      else if (!same(value, peakLeaf.defaultValue)) values[PEAK_PATH] = value;
    }
    if (holidaysLeaf !== undefined) {
      const value = holidaysValue(holidays);
      if (value === undefined) bad[HOLIDAYS_PATH] = t('settings.holidays.error');
      else if (!same(value, holidaysLeaf.defaultValue)) values[HOLIDAYS_PATH] = value;
    }
    if (eventsLeaf !== undefined) {
      const value = forecastEventsValue(events);
      if (value === undefined) bad[FORECAST_EVENTS_PATH] = t('settings.forecast-events.error');
      else if (!same(value, eventsLeaf.defaultValue)) values[FORECAST_EVENTS_PATH] = value;
    }
    if (translationsLeaf !== undefined) {
      const value = translationsValue(translations);
      // A Market file without translations has none: no language is the same as its default.
      const fallback = translationsLeaf.defaultValue ?? {};
      if (value === undefined) bad[TRANSLATIONS_PATH] = t('settings.sms-translations.error');
      else if (!same(value, fallback)) values[TRANSLATIONS_PATH] = value;
    }
    for (const leaf of areaHoursLeaves) {
      const value = hoursValue(areaHours[leaf.path] ?? hoursFrom(null));
      if (value === undefined) bad[leaf.path] = t('settings.hours.error');
      else if (!same(value, leaf.defaultValue)) values[leaf.path] = value;
    }
    for (const leaf of boundaryLeaves) {
      const code = BOUNDARY.exec(leaf.path)?.[1] as string;
      const value = boundaryValue(boundaries[code] ?? []);
      if (value === undefined) bad[BOUNDARIES] = t('settings.boundary.error', { area: code });
      else if (!same(value, leaf.defaultValue)) values[leaf.path] = value;
    }
    if (typesLeaf !== undefined && documentsLeaf !== undefined) {
      const value = courierRulesValue(rules);
      if (value === undefined) bad[VEHICLE_TYPES_PATH] = t('settings.courier-rules.error');
      else {
        if (!same(value.vehicleTypes, typesLeaf.defaultValue)) {
          values[VEHICLE_TYPES_PATH] = value.vehicleTypes;
        }
        if (!same(value.documents, courierRulesValue(rulesOf('defaultValue'))?.documents)) {
          values[DOCUMENTS_PATH] = value.documents;
        }
      }
    }
    for (const leaf of rvLeaves) {
      const value = rvValue(leaf.path, rv[leaf.path]);
      if (!same(value, rvValue(leaf.path, leaf.defaultValue))) values[leaf.path] = value;
    }
    for (const leaf of scanningLeaves) {
      const value = overridesValue(scanning[leaf.path] ?? {});
      if (!same(value, overridesValue(overridesFrom(leaf.defaultValue)))) values[leaf.path] = value;
    }
    for (const leaf of smartLeaves) {
      const value = smartValue(smart, leaf.path);
      if (value === undefined) bad[leaf.path] = t(`settings.smart.error.${SMART_IDS[leaf.path]}`);
      else if (!sameValue(value, leaf.defaultValue)) values[leaf.path] = value;
    }
    for (const leaf of aiLeaves) {
      const value = aiValue(ai, leaf.path);
      const fallback = aiValue(aiOf('defaultValue'), leaf.path);
      if (value === undefined)
        bad[leaf.path] = t(
          `settings.ai.error.${
            leaf.path === AI_PATHS.models
              ? 'models'
              : leaf.path === AI_PATHS.routes
                ? 'routes'
                : 'cap'
          }`,
        );
      else if (!same(value, fallback)) values[leaf.path] = value;
    }
    setWrong(bad);
    if (Object.keys(bad).length > 0) return;
    inFlight.current = true;
    setSaving(true);
    setProblem(null);
    setIssues([]);
    const effectiveFrom = when === 'now' ? null : when === 'tomorrow' ? tomorrowLocal : picked;
    const result = await callApi<SettingChange>(
      'POST',
      `settings/admin/${page.category}/changes`,
      {
        section: page.section,
        values: Object.keys(values).length === 0 ? null : values,
        effectiveFrom,
        note: note.trim() === '' ? null : note.trim(),
      },
      csrfToken,
    );
    inFlight.current = false;
    setSaving(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'settings'));
      const listed = (result.failure.details as { issues?: unknown } | undefined)?.issues;
      setIssues(Array.isArray(listed) ? listed.filter((item) => typeof item === 'string') : []);
      return;
    }
    notify({
      tone: 'success',
      text: t(
        result.body.status === 'pending'
          ? 'settings.saved-pending'
          : when === 'now'
            ? 'settings.saved-now'
            : 'settings.saved-later',
      ),
    });
    setNote('');
    router.refresh();
  }

  const fieldOf = (spec: FieldSpec) => {
    const leaf = leafOf(spec.path);
    const label = t(spec.labelKey, spec.labelValues);
    const defaultText = displayOf(spec.unit, leaf?.defaultValue, currency);
    const help = [
      spec.helpKey !== undefined && t.has(spec.helpKey) ? t(spec.helpKey, spec.helpValues) : null,
      spec.unit === 'toggle'
        ? t(defaultText === true ? 'settings.default-on' : 'settings.default-off')
        : spec.unit === 'choice' && defaultText !== ''
          ? t('settings.default-is', {
              value: t(
                `settings.choice.${spec.labelKey.slice('settings.field.'.length)}.${String(defaultText)}`,
              ),
            })
          : t('settings.default-is', { value: String(defaultText) || '-' }),
    ]
      .filter((part) => part !== null)
      .join(' ');
    if (spec.unit === 'toggle') {
      return (
        <CheckboxRow
          key={spec.path}
          label={label}
          help={help}
          checked={shown[spec.path] === true}
          disabled={locked}
          onChange={(event) => setShown({ ...shown, [spec.path]: event.target.checked })}
        />
      );
    }
    if (spec.unit === 'choice') {
      const choiceId = spec.labelKey.slice('settings.field.'.length);
      return (
        <Select
          key={spec.path}
          label={label}
          help={help}
          value={String(shown[spec.path] ?? '')}
          disabled={locked}
          onChange={(event) => setShown({ ...shown, [spec.path]: event.target.value })}
          options={(spec.choices ?? []).map((value) => ({
            value,
            label: t(`settings.choice.${choiceId}.${value}`),
          }))}
        />
      );
    }
    if (spec.unit === 'text') {
      const id = `${formId}-${spec.path}`;
      return (
        <div key={spec.path} className="flex flex-col gap-1.5">
          <label htmlFor={id} className="text-sm font-medium text-fg">
            {label}
          </label>
          <textarea
            id={id}
            rows={3}
            maxLength={400}
            value={String(shown[spec.path] ?? '')}
            disabled={locked}
            aria-describedby={`${id}-help`}
            onChange={(event) => setShown({ ...shown, [spec.path]: event.target.value })}
            className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
          />
          <p id={`${id}-help`} className="text-sm text-fg-muted">
            {help}
          </p>
        </div>
      );
    }
    return (
      <TextField
        key={spec.path}
        label={`${label} (${t(`settings.unit.${spec.unit}`, { currency })})`}
        help={help}
        inputMode={
          spec.unit === 'money' ||
          spec.unit === 'km' ||
          spec.unit === 'bps' ||
          spec.unit === 'percent'
            ? 'decimal'
            : 'numeric'
        }
        value={String(shown[spec.path] ?? '')}
        disabled={locked}
        error={wrong[spec.path]}
        onChange={(event) => setShown({ ...shown, [spec.path]: event.target.value })}
      />
    );
  };

  const rate = (path: string): number => {
    const spec = specs.find((item) => item.path === path);
    if (spec === undefined) return 0;
    const value = valueOf(spec.unit, shown[path] ?? '', currency);
    return typeof value === 'number' ? value : 0;
  };

  return (
    <form id={formId} method="post" noValidate onSubmit={(event) => void submit(event)}>
      {page.section === 'dispatch-pay-boost' ? (
        <div className="mb-4">
          <Banner tone="info" title={t('settings.smart.boost-paid.title')}>
            {t('settings.smart.boost-paid.body')}
          </Banner>
        </div>
      ) : null}
      {problem === null ? null : (
        <div className="mb-4">
          <Banner tone="critical" title={problem}>
            {issues.length === 0 ? null : (
              <ul className="list-disc ps-5">
                {issues.map((issue) => (
                  <li key={issue}>
                    <code dir="ltr">{issue}</code>
                  </li>
                ))}
              </ul>
            )}
          </Banner>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-4">
          {cards.map((card) => (
            <Card key={card.id} title={t(card.titleKey, card.titleValues)}>
              <div className="flex flex-col gap-4">{card.fields.map(fieldOf)}</div>
            </Card>
          ))}
          {hoursLeaf === undefined ? null : (
            <HoursEditor
              value={hours}
              onChange={setHours}
              disabled={locked}
              error={wrong[HOURS_PATH]}
            />
          )}
          {areaHoursLeaves.map((leaf) => (
            <HoursEditor
              key={leaf.path}
              area={AREA_HOURS.exec(leaf.path)?.[1] as string}
              value={areaHours[leaf.path] ?? hoursFrom(null)}
              onChange={(next) => setAreaHours({ ...areaHours, [leaf.path]: next })}
              disabled={locked}
              error={wrong[leaf.path]}
            />
          ))}
          {peakLeaf === undefined ? null : (
            <PeakWindowsEditor
              value={peak}
              onChange={setPeak}
              disabled={locked}
              error={wrong[PEAK_PATH]}
            />
          )}
          {holidaysLeaf === undefined ? null : (
            <HolidaysEditor
              value={holidays}
              onChange={setHolidays}
              disabled={locked}
              error={wrong[HOLIDAYS_PATH]}
            />
          )}
          {eventsLeaf === undefined ? null : (
            <ForecastEventsEditor
              value={events}
              onChange={setEvents}
              disabled={locked}
              error={wrong[FORECAST_EVENTS_PATH]}
            />
          )}
          {translationsLeaf === undefined ? null : (
            <SmsTranslationsEditor
              value={translations}
              onChange={setTranslations}
              disabled={locked}
              error={wrong[TRANSLATIONS_PATH]}
            />
          )}
          {windowsLeaf === undefined ? null : (
            <WindowsEditor
              value={windows}
              onChange={setWindows}
              disabled={locked}
              error={wrong[WINDOWS_PATH]}
            />
          )}
          {rvLeaves.some((leaf) => leaf.path === RETURNS_VERIFICATION_PATHS.types) ? (
            <ReturnTypesEditor
              value={returnTypesFrom(rv[RETURNS_VERIFICATION_PATHS.types])}
              onChange={(next) => setRv({ ...rv, [RETURNS_VERIFICATION_PATHS.types]: next })}
              disabled={locked}
              currency={currency}
            />
          ) : null}
          {rvLeaves.some((leaf) => leaf.path === RETURNS_VERIFICATION_PATHS.categories) ? (
            <CategoriesEditor
              value={categoriesFrom(rv[RETURNS_VERIFICATION_PATHS.categories])}
              onChange={(next) => setRv({ ...rv, [RETURNS_VERIFICATION_PATHS.categories]: next })}
              disabled={locked}
            />
          ) : null}
          {rvLeaves.some((leaf) => leaf.path === RETURNS_VERIFICATION_PATHS.methods) ? (
            <MethodsEditor
              value={methodsFrom(rv[RETURNS_VERIFICATION_PATHS.methods])}
              onChange={(next) => setRv({ ...rv, [RETURNS_VERIFICATION_PATHS.methods]: next })}
              disabled={locked}
            />
          ) : null}
          {scanningLeaves.map((leaf) => {
            const kind = leaf.path === SCANNING_PATHS.areas ? 'areas' : 'merchants';
            return (
              <ScanOverridesEditor
                key={leaf.path}
                kind={kind}
                value={scanning[leaf.path] ?? {}}
                onChange={(next) => setScanning({ ...scanning, [leaf.path]: next })}
                disabled={locked}
                keys={kind === 'areas' ? areaCodes : Object.keys(merchants)}
                nameOf={(key) =>
                  kind === 'areas'
                    ? t('settings.scanning.areas.name', { area: key })
                    : (merchants[key] ?? key)
                }
              />
            );
          })}
          {smartLeaves.some((leaf) => leaf.path === SMART_PATHS.eta) ? (
            <EtaEditor
              value={smart.eta}
              onChange={(eta) => setSmart({ ...smart, eta })}
              disabled={locked}
              error={wrong[SMART_PATHS.eta]}
            />
          ) : null}
          {smartLeaves.some((leaf) => leaf.path === SMART_PATHS.coldChain) ? (
            <ColdChainEditor
              value={smart.cold}
              onChange={(cold) => setSmart({ ...smart, cold })}
              disabled={locked}
              error={wrong[SMART_PATHS.coldChain]}
            />
          ) : null}
          {smartLeaves.some((leaf) => leaf.path === SMART_PATHS.escalation) ? (
            <EscalationEditor
              value={smart.escalation}
              onChange={(escalation) => setSmart({ ...smart, escalation })}
              disabled={locked}
              error={wrong[SMART_PATHS.escalation]}
            />
          ) : null}
          {smartLeaves.some((leaf) => leaf.path === SMART_PATHS.declineReasons) ? (
            <DeclineReasonsEditor
              value={smart.reasons}
              onChange={(reasons) => setSmart({ ...smart, reasons })}
              disabled={locked}
              error={wrong[SMART_PATHS.declineReasons]}
            />
          ) : null}
          {smartLeaves.some((leaf) => leaf.path === SMART_PATHS.areaModes) ? (
            <AreaModesEditor
              value={smart.areaModes}
              onChange={(areaModes) => setSmart({ ...smart, areaModes })}
              disabled={locked}
              error={wrong[SMART_PATHS.areaModes]}
              areas={areaCodes}
            />
          ) : null}
          {smartLeaves.some((leaf) => leaf.path === SMART_PATHS.windows) ? (
            <ModeWindowsEditor
              value={smart.windows}
              onChange={(windows) => setSmart({ ...smart, windows })}
              disabled={locked}
              error={wrong[SMART_PATHS.windows]}
              areas={areaCodes}
            />
          ) : null}
          {aiLeaves.length === 0 ? null : (
            <AiEditor
              value={ai}
              onChange={setAi}
              families={aiFamilies}
              routes={aiRoutes}
              disabled={locked}
              errors={{
                capabilityDay: wrong[AI_PATHS.capabilityDay],
                models: wrong[AI_PATHS.models],
                routes: wrong[AI_PATHS.routes],
              }}
            />
          )}
          {page.section === 'smart-dispatch' ? (
            <p className="text-sm text-fg-muted">{t('settings.smart.stacking')}</p>
          ) : null}
          {rulesLeaves ? (
            <CourierRulesEditor
              value={rules}
              offered={offeredTypes}
              onChange={setRules}
              disabled={locked}
              error={wrong[VEHICLE_TYPES_PATH]}
            />
          ) : null}
          {boundaryLeaves.length === 0 ? null : (
            <BoundaryEditor
              areas={boundaryLeaves.map((leaf) => BOUNDARY.exec(leaf.path)?.[1] as string)}
              value={boundaries}
              onChange={setBoundaries}
              disabled={locked}
              error={wrong[BOUNDARIES]}
              map={map}
            />
          )}
          {canEdit ? (
            <Card title={t('settings.takes-effect')}>
              <div className="flex flex-col gap-4">
                <Select
                  label={t('settings.effective.label')}
                  help={t('settings.effective.help', { zone: page.context.timeZone })}
                  value={when}
                  disabled={locked}
                  onChange={(event) => setWhen(event.target.value as When)}
                  options={[
                    { value: 'now', label: t('settings.effective.now') },
                    { value: 'tomorrow', label: t('settings.effective.tomorrow') },
                    { value: 'pick', label: t('settings.effective.pick') },
                  ]}
                />
                {when === 'pick' ? (
                  <TextField
                    type="datetime-local"
                    label={t('settings.effective.at')}
                    value={picked}
                    disabled={locked}
                    onChange={(event) => setPicked(event.target.value)}
                  />
                ) : null}
                <TextField
                  label={t('settings.note.label')}
                  help={t('settings.note.help')}
                  optionalLabel={t('settings.optional')}
                  maxLength={200}
                  value={note}
                  disabled={locked}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            </Card>
          ) : null}
        </div>
        {page.section === 'rate-card' ? (
          <div>
            <QuotePreview
              currency={currency}
              taxRateBps={page.context.taxRateBps}
              pricesIncludeTax={page.context.pricesIncludeTax}
              vehicles={cards
                .filter((card) => card.id.startsWith('vehicle-'))
                .map((card) => {
                  const vehicle = card.id.slice('vehicle-'.length);
                  return {
                    vehicle,
                    baseFee: rate(`delivery.rateCard.vehicles.${vehicle}.baseFee`),
                    perKm: rate(`delivery.rateCard.vehicles.${vehicle}.perKm`),
                  };
                })}
              coldChain={{
                ambient: rate('delivery.rateCard.coldChainSurcharge.ambient'),
                chilled: rate('delivery.rateCard.coldChainSurcharge.chilled'),
                frozen: rate('delivery.rateCard.coldChainSurcharge.frozen'),
              }}
              scheduledDiscountBps={rate('delivery.rateCard.scheduledDiscountBps')}
              minimumFare={rate('delivery.rateCard.minimumFare')}
            />
          </div>
        ) : null}
      </div>
      {canEdit && page.pending === null ? (
        <div className="sticky bottom-0 mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface py-3">
          <span className="me-auto text-sm text-fg-muted" aria-live="polite">
            {dirty ? t('settings.unsaved') : ''}
          </span>
          <Button type="button" variant="secondary" onClick={toDefaults} disabled={saving}>
            {t('settings.to-defaults')}
          </Button>
          <Button type="button" variant="secondary" onClick={reset} disabled={saving || !dirty}>
            {t('settings.discard')}
          </Button>
          <Button type="submit" loading={saving}>
            {t(page.needsApproval ? 'settings.send-for-approval' : 'settings.save')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
