'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Select,
  Tabs,
  TextField,
  createChime,
  type BadgeTone,
  type Chime,
} from '@mondapac-drive/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { BaseMap } from '../live-map/base-style.ts';
import { MapCanvas, type CourierTone } from '../live-map/map-canvas.tsx';
import { MapStream } from '../live-map/map-stream.ts';
import type { MapDelivery, NearbyCourier } from '../live-map/model.ts';
import { ActionButton } from '../ops/action-button.tsx';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { CANCELLABLE, type GeoPoint } from '../ops/types.ts';
import { shortId } from '../shared/short-id.ts';
import {
  QUEUES,
  bestSuggestion,
  canAssign,
  canRedispatch,
  courierStates,
  exceptionOf,
  liveOffers,
  minutesLeft,
  newExceptions,
  queueCounts,
  queueOf,
  queueRows,
  stepSelection,
  type BoardRow,
  type BoardSettings,
  type CourierSuggestion,
  type Queue,
} from './model.ts';

/** The board reads its data again this often (handoff 63: a 10 s poll without a change stream). */
export const REFRESH_MS = 10_000;
/** Couriers on the map: the widest circle and the most per stream event. */
const MAP_RADIUS_M = 20_000;
const MAP_LIMIT = 50;

export interface DispatchBoardProps {
  readonly rows: readonly BoardRow[];
  readonly settings: BoardSettings;
  readonly truncated: boolean;
  /** When the page server read the rows (ISO), the clock until the browser's own ticks. */
  readonly readAt: string;
  /** Null without `tracking.map.view` or a map center for the Market. */
  readonly map: {
    /** Null: no base map for this Market; the queues and the detail still work. */
    readonly baseMap: BaseMap | null;
    readonly center: GeoPoint;
    readonly zoom: number;
  } | null;
  readonly courierNames: Readonly<Record<string, string>>;
  readonly merchantNames: Readonly<Record<string, string>>;
  readonly activeCouriers: readonly { readonly accountId: string; readonly name: string }[];
  readonly can: { readonly assign: boolean; readonly cancel: boolean };
  /**
   * Fleet courier ids by identity account id, for a note to the assigned courier (sent as a
   * fleet message). Empty without `fleet.courier.message`: no note form then.
   */
  readonly fleetIds?: Readonly<Record<string, string>>;
  readonly csrfToken: string;
}

const EXCEPTION_TONE: Readonly<Record<string, BadgeTone>> = {
  'cold-chain-breach': 'critical',
  'dispatch-exhausted': 'critical',
  failed: 'critical',
  late: 'attention',
};

/** Whether a key press belongs to a form field or an open dialog, not to the board. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('dialog[open]') !== null) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** The browser's clock, read once a second for the countdowns. */
function useNow(start: string): number {
  const [now, setNow] = useState(() => Date.parse(start));
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.timeOrigin + performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * The dispatcher's board (handoff 63): five queues sorted by urgency, the live map, and the
 * selected delivery with the couriers nearest its pickup. One click assigns, reassigns,
 * redispatches or cancels through the existing routes; several unassigned or exception rows can
 * be redispatched or given to one courier together. A chime and a badge announce a delivery
 * entering Exceptions. Keys: j/k move, a assigns the best courier, r redispatches, x ticks.
 */
export function DispatchBoard({
  rows,
  settings,
  truncated,
  readAt,
  map,
  courierNames,
  merchantNames,
  activeCouriers,
  can,
  fleetIds = {},
  csrfToken,
}: DispatchBoardProps) {
  const t = useTranslations('dispatch-board');
  const root = useTranslations();
  const statusLabel = useTranslations('deliveries.status');
  const format = useFormatter();
  const router = useRouter();
  const notify = useNotice();
  const now = useNow(readAt);
  // The board opens on the first queue with work in it (Unassigned when all are empty).
  const [queue, setQueue] = useState<Queue>(() => {
    const opening = queueCounts(rows, Date.parse(readAt));
    return QUEUES.find((id) => opening[id] > 0) ?? 'unassigned';
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [suggestions, setSuggestions] = useState<{
    readonly deliveryId: string;
    readonly list: readonly CourierSuggestion[] | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [bulkAssign, setBulkAssign] = useState(false);
  const [bulkCourier, setBulkCourier] = useState('');
  const [couriers, setCouriers] = useState<readonly NearbyCourier[]>([]);
  const [unread, setUnread] = useState(0);
  const [note, setNote] = useState('');
  const [sound, setSound] = useState(false);
  const chime = useRef<Chime | null>(null);
  const known = useRef<ReadonlySet<string> | null>(null);

  // A poll keeps the board current; the router keeps this component's state across reads.
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  // Couriers on the map come from the live map's stream.
  useEffect(() => {
    if (map === null) return;
    const live = new MapStream({
      onCouriers: setCouriers,
      onState: (state) => {
        if (state === 'signed-out') window.location.assign('/session-ended');
      },
    });
    live.start({ center: map.center, radiusM: MAP_RADIUS_M, limit: MAP_LIMIT });
    return () => live.stop();
  }, [map]);

  // Alerts: a delivery entering Exceptions (late, cold breach, failed, every round lapsed).
  useEffect(() => {
    const ids = new Set(
      rows.filter((row) => queueOf(row, now) === 'exceptions').map((row) => row.id),
    );
    if (known.current !== null) {
      const fresh = newExceptions(rows, known.current, now);
      if (fresh.length > 0) {
        setUnread((count) => count + fresh.length);
        if (sound) void chime.current?.play();
      }
    }
    known.current = ids;
  }, [rows, now, sound]);

  const counts = useMemo(() => queueCounts(rows, now), [rows, now]);
  const visible = useMemo(() => queueRows(rows, queue, now), [rows, queue, now]);
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const nameOf = (id: string) => courierNames[id] ?? shortId(id);
  const states = useMemo(() => courierStates(rows, now), [rows, now]);
  const courierTone = useCallback(
    (courierId: string): CourierTone => states.get(courierId) ?? 'idle',
    [states],
  );

  async function sendNote(row: BoardRow): Promise<void> {
    const fleetId = row.courierId === null ? undefined : fleetIds[row.courierId];
    const text = note.trim();
    if (fleetId === undefined || text === '' || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `fleet/admin/couriers/${fleetId}/messages`,
      { text: t('note.text', { number: shortId(row.id), note: text }) },
      csrfToken,
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(messageFor(root, result.failure.code, 'couriers'));
      return;
    }
    setNote('');
    notify({ tone: 'success', text: t('note.sent', { name: nameOf(row.courierId!) }) });
  }
  const tickable = queue === 'unassigned' || queue === 'exceptions';

  const loadSuggestions = useCallback(async (deliveryId: string) => {
    setSuggestions({ deliveryId, list: null });
    const result = await callApi<{ readonly couriers: readonly CourierSuggestion[] }>(
      'GET',
      `dispatch/admin/deliveries/${deliveryId}/couriers`,
    );
    setSuggestions((current) =>
      current?.deliveryId === deliveryId
        ? { deliveryId, list: result.ok ? result.body.couriers : [] }
        : current,
    );
  }, []);

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      setProblem(null);
      const row = rows.find((candidate) => candidate.id === id);
      if (id !== null && row !== undefined && can.assign && canAssign(row)) {
        void loadSuggestions(id);
      } else {
        setSuggestions(null);
      }
    },
    [rows, can.assign, loadSuggestions],
  );

  // The most urgent delivery of the first queue is selected when the board opens.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const first = visible[0];
    if (first !== undefined) select(first.id);
  }, [visible, select]);

  function chooseQueue(next: string): void {
    const chosen = next as Queue;
    setQueue(chosen);
    setPicked(new Set());
    if (chosen === 'exceptions') setUnread(0);
    select(queueRows(rows, chosen, now)[0]?.id ?? null);
  }

  function tick(id: string): void {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function assign(row: BoardRow, suggestion: CourierSuggestion): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `dispatch/admin/deliveries/${row.id}/assign`,
      { courierId: suggestion.courierId, vehicle: suggestion.vehicle },
      csrfToken,
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(messageFor(root, result.failure.code, 'deliveries'));
      router.refresh();
      return;
    }
    notify({
      tone: 'success',
      text: t('assigned', { number: shortId(row.id), name: nameOf(suggestion.courierId) }),
    });
    router.refresh();
    void loadSuggestions(row.id);
  }

  async function redispatch(row: BoardRow): Promise<void> {
    if (busy || !canRedispatch(row)) return;
    setBusy(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `dispatch/admin/deliveries/${row.id}/redispatch`,
      {},
      csrfToken,
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(messageFor(root, result.failure.code, 'deliveries'));
      return;
    }
    notify({ tone: 'success', text: t('redispatched', { number: shortId(row.id) }) });
    router.refresh();
  }

  /** Runs one command per ticked row in turn; the notice says how many went through. */
  async function bulk(
    action: 'redispatch' | 'assign',
    targets: readonly BoardRow[],
    body: (row: BoardRow) => Record<string, unknown>,
  ): Promise<void> {
    if (busy || targets.length === 0) return;
    setBusy(true);
    let done = 0;
    for (const row of targets) {
      const result = await callApi(
        'POST',
        `dispatch/admin/deliveries/${row.id}/${action}`,
        body(row),
        csrfToken,
      );
      if (result.ok) done += 1;
    }
    setBusy(false);
    setPicked(new Set());
    notify({
      tone: done === targets.length ? 'success' : 'critical',
      text: t(`bulk.${action}-done`, { done, total: targets.length }),
    });
    router.refresh();
  }

  const pickedRows = rows.filter((row) => picked.has(row.id));
  const redispatchable = pickedRows.filter(canRedispatch);
  const assignable = pickedRows.filter(canAssign);

  // Keyboard: j/k move, a assigns the best suggestion, r redispatches, x ticks.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || typing(event.target)) return;
    const ids = visible.map((row) => row.id);
    if (event.key === 'j' || event.key === 'k') {
      event.preventDefault();
      select(stepSelection(ids, selectedId, event.key === 'j' ? 1 : -1));
    } else if (event.key === 'a' && selected !== null && can.assign) {
      const best =
        suggestions?.deliveryId === selected.id && suggestions.list !== null
          ? bestSuggestion(suggestions.list)
          : null;
      if (best !== null) void assign(selected, best);
    } else if (event.key === 'r' && selected !== null && can.assign) {
      void redispatch(selected);
    } else if (event.key === 'x' && selected !== null && tickable) {
      tick(selected.id);
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  async function toggleSound(): Promise<void> {
    if (sound) {
      setSound(false);
      return;
    }
    chime.current ??= createChime();
    setSound(await chime.current.unlock());
  }

  // Late is a board kind only; the map pins the delivery's own exceptions (read once per refresh).
  const mapDeliveries: readonly MapDelivery[] = useMemo(
    () =>
      rows.map((row) => {
        const kind = exceptionOf(row, Date.parse(readAt));
        return {
          id: row.id,
          reference: row.reference,
          status: row.status,
          temperature: row.temperature,
          courierId: row.courierId,
          pickup: row.pickup,
          dropoff: row.dropoff,
          exception: kind === null || kind === 'late' ? null : kind,
        };
      }),
    [rows, readAt],
  );

  const due = (row: BoardRow) => {
    const left = minutesLeft(row, now);
    return left < 0 ? t('due.late', { minutes: -left }) : t('due.left', { minutes: left });
  };
  const km = (metres: number) =>
    t('distance', { km: format.number(metres / 1000, { maximumFractionDigits: 1 }) });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <Badge tone="success">{t('live', { seconds: REFRESH_MS / 1000 })}</Badge>
        <span className="ms-auto flex flex-wrap items-center gap-2">
          {unread > 0 ? (
            <Button variant="secondary" onClick={() => chooseQueue('exceptions')}>
              {t('alerts.new', { count: unread })}
            </Button>
          ) : null}
          <Button variant="secondary" aria-pressed={sound} onClick={() => void toggleSound()}>
            {sound ? t('alerts.sound-on') : t('alerts.sound-off')}
          </Button>
        </span>
      </div>
      <p className="text-fg-muted">
        {t('intro', {
          minutes: settings.onDemandTargetMinutes,
          rounds: settings.maxRounds,
        })}
      </p>
      <p className="sr-only" aria-live="polite">
        {unread > 0 ? t('alerts.new', { count: unread }) : ''}
      </p>
      {settings.mode === 'manual' ? (
        <Banner tone="info" title={t('manual.title')}>
          {t('manual.body')}
        </Banner>
      ) : null}
      {truncated ? <Banner tone="attention">{t('truncated')}</Banner> : null}
      <Tabs
        label={t('queues')}
        activeId={queue}
        onSelect={chooseQueue}
        items={QUEUES.map((id) => ({ id, label: t(`queue.${id}`, { count: counts[id] }) }))}
      />
      {picked.size > 0 ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface p-3"
          role="region"
          aria-label={t('bulk.label')}
        >
          <span className="font-medium">{t('bulk.ticked', { count: picked.size })}</span>
          {can.assign ? (
            <>
              <Button
                variant="secondary"
                loading={busy}
                disabled={redispatchable.length === 0}
                onClick={() => void bulk('redispatch', redispatchable, () => ({}))}
              >
                {t('bulk.redispatch', { count: redispatchable.length })}
              </Button>
              <Button
                variant="secondary"
                disabled={assignable.length === 0 || activeCouriers.length === 0}
                onClick={() => setBulkAssign(true)}
              >
                {t('bulk.assign', { count: assignable.length })}
              </Button>
            </>
          ) : null}
          <Button variant="link" onClick={() => setPicked(new Set())}>
            {t('bulk.clear')}
          </Button>
        </div>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(0,22rem)]">
        <Card title={t(`queue.${queue}`, { count: visible.length })}>
          {visible.length === 0 ? (
            <p className="text-fg-muted">{t('empty')}</p>
          ) : (
            <ul
              className="-mx-2 flex max-h-[70vh] flex-col divide-y divide-line overflow-y-auto px-2"
              aria-label={t('rows')}
            >
              {visible.map((row) => {
                const offers = liveOffers(row, now);
                const kind = exceptionOf(row, now);
                const left = minutesLeft(row, now);
                const number = shortId(row.id);
                return (
                  <li key={row.id} className="flex items-start gap-2 py-1">
                    {tickable ? (
                      <input
                        type="checkbox"
                        className="mt-2.5 size-5 shrink-0"
                        checked={picked.has(row.id)}
                        onChange={() => tick(row.id)}
                        aria-label={t('tick', { number })}
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => select(row.id)}
                      aria-pressed={row.id === selectedId}
                      className={`flex min-h-12 min-w-0 flex-1 flex-col gap-1 rounded-md p-2 text-start focus-visible:outline-2 focus-visible:outline-focus ${
                        row.id === selectedId ? 'bg-accent/10' : 'hover:bg-fg/5'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-semibold">#{number}</span>
                        <span className="sr-only">{row.reference}</span>
                        {row.temperature === 'ambient' ? null : (
                          <Badge tone="info">{t(`temperature.${row.temperature}`)}</Badge>
                        )}
                        {row.scheduled ? <Badge tone="neutral">{t('scheduled')}</Badge> : null}
                        <span
                          className={`ms-auto shrink-0 font-medium ${
                            left < 0 ? 'text-critical' : left < 20 ? 'text-attention' : ''
                          }`}
                        >
                          {due(row)}
                        </span>
                      </span>
                      {kind !== null ||
                      (queue === 'offering' && offers[0] !== undefined) ||
                      (row.courierId !== null && queue !== 'offering') ? (
                        <span className="flex flex-wrap items-center gap-1">
                          {kind !== null ? (
                            <Badge tone={EXCEPTION_TONE[kind] ?? 'critical'}>
                              {t(`exception.${kind}`)}
                            </Badge>
                          ) : null}
                          {queue === 'offering' && row.job !== null && offers[0] !== undefined ? (
                            <Badge tone="attention">
                              {t('offer', {
                                round: row.job.round,
                                seconds: Math.max(
                                  0,
                                  Math.round((Date.parse(offers[0].expiresAt) - now) / 1000),
                                ),
                              })}
                            </Badge>
                          ) : null}
                          {row.courierId !== null && queue !== 'offering' ? (
                            <Badge tone="success">{nameOf(row.courierId)}</Badge>
                          ) : null}
                        </span>
                      ) : null}
                      <span className="truncate text-sm text-fg-muted" title={row.reference}>
                        {t('route', {
                          merchant: merchantNames[row.merchantId] ?? shortId(row.merchantId),
                          from: row.pickupPostcode,
                          to: row.dropoffPostcode,
                        })}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title={t('map.title', { count: couriers.length })}>
          {map === null ? (
            <p className="text-fg-muted">{t('map.none')}</p>
          ) : map.baseMap === null ? (
            <Banner tone="info">{t('map.no-base-map')}</Banner>
          ) : (
            <MapCanvas
              baseMap={map.baseMap}
              center={map.center}
              zoom={map.zoom}
              label={t('map.label')}
              couriers={couriers}
              courierTone={courierTone}
              deliveries={
                selected === null
                  ? mapDeliveries
                  : mapDeliveries.filter((delivery) => delivery.id === selected.id)
              }
              selectedId={selectedId}
              trail={[]}
              onSelect={(id) => {
                const row = rows.find((candidate) => candidate.id === id);
                if (row !== undefined) setQueue(queueOf(row, now));
                select(id);
              }}
              fit={
                selected === null
                  ? undefined
                  : [selected.pickup, selected.dropoff].filter(
                      (point): point is GeoPoint => point !== null,
                    )
              }
            />
          )}
          {map !== null && map.baseMap !== null ? (
            <ul
              className="mt-2 flex flex-wrap gap-4 text-sm text-fg-muted"
              aria-label={t('legend.label')}
            >
              {(['idle', 'busy', 'offered'] as const).map((tone) => (
                <li key={tone} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`inline-block size-3 rounded-full ${
                      tone === 'idle'
                        ? 'bg-success-fg'
                        : tone === 'busy'
                          ? 'bg-attention-fg'
                          : 'bg-fg-muted'
                    }`}
                  />
                  {t(`legend.${tone}`)}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 xl:col-span-1">
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
          {selected === null ? (
            <Card title={t('detail.title-none')}>
              <p className="text-fg-muted">{t('detail.pick')}</p>
            </Card>
          ) : (
            detail()
          )}
        </div>
      </div>
      <p className="text-sm text-fg-muted">{t('keys')}</p>
      <Dialog
        open={bulkAssign}
        title={t('bulk.assign-title', { count: assignable.length })}
        onClose={() => setBulkAssign(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setBulkAssign(false)}>
              {t('bulk.keep')}
            </Button>
            <Button
              disabled={bulkCourier === ''}
              loading={busy}
              onClick={() => {
                setBulkAssign(false);
                void bulk('assign', assignable, (row) => ({
                  courierId: bulkCourier,
                  vehicle: row.vehicle,
                }));
              }}
            >
              {t('bulk.assign-action')}
            </Button>
          </>
        }
      >
        <p className="mb-4 text-fg-muted">{t('bulk.assign-help')}</p>
        <Select
          label={t('bulk.courier')}
          placeholder={t('bulk.choose')}
          options={activeCouriers.map((row) => ({ value: row.accountId, label: row.name }))}
          value={bulkCourier}
          onChange={(event) => setBulkCourier(event.target.value)}
        />
      </Dialog>
    </div>
  );

  function detail() {
    if (selected === null) return null;
    const row = selected;
    const kind = exceptionOf(row, now);
    const offers = liveOffers(row, now);
    const list = suggestions?.deliveryId === row.id ? suggestions.list : null;
    const number = shortId(row.id);
    return (
      <Card title={t('detail.title', { number })}>
        <p className="flex flex-wrap gap-2">
          <Badge tone="info">{statusLabel(row.status)}</Badge>
          {kind === null ? null : (
            <Badge tone={EXCEPTION_TONE[kind] ?? 'critical'}>{t(`exception.${kind}`)}</Badge>
          )}
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
          <dt className="text-fg-muted">{t('detail.reference')}</dt>
          <dd className="break-all">{row.reference}</dd>
          <dt className="text-fg-muted">{t('detail.due')}</dt>
          <dd>
            {format.dateTime(new Date(row.dueAt), { timeStyle: 'short' })} ({due(row)})
          </dd>
          <dt className="text-fg-muted">{t('detail.merchant')}</dt>
          <dd>{merchantNames[row.merchantId] ?? shortId(row.merchantId)}</dd>
          <dt className="text-fg-muted">{t('detail.stops')}</dt>
          <dd>{t('detail.postcodes', { from: row.pickupPostcode, to: row.dropoffPostcode })}</dd>
          <dt className="text-fg-muted">{t('detail.parcel')}</dt>
          <dd>
            {t('detail.parcel-value', {
              vehicle: root(`deliveries.vehicle.${row.vehicle}`),
              temperature: t(`temperature.${row.temperature}`),
            })}
          </dd>
          <dt className="text-fg-muted">{t('detail.courier')}</dt>
          <dd>
            {row.courierId !== null
              ? nameOf(row.courierId)
              : offers.length > 0 && row.job !== null
                ? t('detail.offered', {
                    names: offers.map((offer) => nameOf(offer.courierId)).join(', '),
                    round: row.job.round,
                    rounds: settings.maxRounds,
                  })
                : t('detail.no-courier')}
          </dd>
        </dl>
        {can.assign && canAssign(row) ? (
          <section className="flex flex-col gap-2" aria-label={t('suggest.title')}>
            <h3 className="font-semibold">{t('suggest.title')}</h3>
            {list === null ? (
              <p className="text-fg-muted">{t('suggest.loading')}</p>
            ) : list.length === 0 ? (
              <p className="text-fg-muted">{t('suggest.none')}</p>
            ) : (
              <ol className="flex flex-col divide-y divide-line">
                {list.map((suggestion, index) => (
                  <li
                    key={suggestion.courierId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium">
                        {nameOf(suggestion.courierId)} · {km(suggestion.distanceMetres)}
                      </span>
                      <span className="text-sm text-fg-muted">
                        {[
                          root(`deliveries.vehicle.${suggestion.vehicle}`),
                          suggestion.coldBox ? t('suggest.cold-box') : null,
                          suggestion.offeredNow ? t('suggest.offered') : null,
                          suggestion.declined ? t('suggest.declined') : null,
                        ]
                          .filter((part) => part !== null)
                          .join(' · ')}
                      </span>
                    </span>
                    <Button
                      variant={index === 0 ? 'primary' : 'secondary'}
                      loading={busy}
                      aria-label={t('suggest.assign-name', {
                        name: nameOf(suggestion.courierId),
                        number,
                      })}
                      onClick={() => void assign(row, suggestion)}
                    >
                      {row.courierId === null ? t('suggest.assign') : t('suggest.reassign')}
                    </Button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        ) : null}
        {row.courierId !== null && fleetIds[row.courierId] !== undefined ? (
          <form
            method="post"
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendNote(row);
            }}
          >
            <TextField
              label={t('note.label')}
              help={t('note.help', { name: nameOf(row.courierId) })}
              maxLength={400}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <span>
              <Button
                type="submit"
                variant="secondary"
                loading={busy}
                disabled={note.trim() === ''}
              >
                {t('note.send')}
              </Button>
            </span>
          </form>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {can.assign && canRedispatch(row) ? (
            <Button variant="secondary" loading={busy} onClick={() => void redispatch(row)}>
              {t('redispatch')}
            </Button>
          ) : null}
          {can.cancel && CANCELLABLE.has(row.status) ? (
            <ActionButton
              label={root('deliveries.cancel.button')}
              path={`delivery/admin/deliveries/${row.id}/cancel`}
              csrfToken={csrfToken}
              done={root('deliveries.cancel.done')}
              variant="destructive"
              errorScope="deliveries"
              confirm={{
                title: root('deliveries.cancel.title'),
                body: root('deliveries.cancel.body'),
                action: root('deliveries.cancel.action'),
                keep: root('deliveries.cancel.keep'),
                reason: {
                  label: root('deliveries.cancel.reason'),
                  help: root('deliveries.cancel.reason-help'),
                  required: root('deliveries.cancel.required'),
                },
              }}
            />
          ) : null}
          <a
            className="inline-flex min-h-12 items-center font-medium text-link underline"
            href={`/deliveries/${row.id}`}
          >
            {t('open')}
          </a>
        </div>
      </Card>
    );
  }
}
