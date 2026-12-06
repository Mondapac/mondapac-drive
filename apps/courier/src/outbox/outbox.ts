import { ApiError, type CourierApi, type JobEvent, type PhotoFile } from '../api/client';
import type { FailureReason, Job } from '../api/schemas';
import type { Clock } from '../platform/clock/clock';

/**
 * The outbox: job updates the courier made on a shift without signal wait here and go to the
 * server in order once it answers again. Only updates that need no answer at the door queue:
 * arrivals, pickup, a failed delivery and a delivery proved by photo. A delivery proved by PIN
 * never queues, because the server checks the PIN and the courier must still be at the door to
 * hear that it is wrong; a PIN is therefore never stored on the phone.
 */
export type QueuedEvent =
  | { readonly type: 'arrived_at_pickup' }
  | { readonly type: 'picked_up'; readonly temperatureCelsius?: number }
  | { readonly type: 'arrived_at_dropoff' }
  | {
      readonly type: 'delivered';
      /** The photo still on the phone (`file`), or already uploaded (`photoRef`). */
      readonly proof:
        | { readonly kind: 'photo-file'; readonly file: PhotoFile }
        | { readonly kind: 'photo'; readonly photoRef: string };
      readonly temperatureCelsius?: number;
    }
  | { readonly type: 'delivery_failed'; readonly reason: FailureReason; readonly details?: string };

export interface OutboxEntry {
  readonly deliveryId: string;
  readonly event: QueuedEvent;
  /** When the courier made the update (ms); shown nowhere, kept for support. */
  readonly queuedAt: number;
  /** Failed sends so far; sets the wait before the next one. */
  readonly attempts: number;
}

/** An update the server refused for good: the job screen shows it and the courier redoes it. */
export interface OutboxRefusal {
  readonly deliveryId: string;
  readonly error: ApiError;
}

export interface OutboxSnapshot {
  readonly entries: readonly OutboxEntry[];
  readonly refusals: readonly OutboxRefusal[];
  /** When the next automatic send is due (ms), or null with nothing waiting. */
  readonly retryAt: number | null;
}

/** Where the queue is kept between starts; the platform keystore on a phone (outbox-store.ts). */
export interface OutboxStorage {
  load(): Promise<readonly OutboxEntry[]>;
  save(entries: readonly OutboxEntry[]): Promise<void>;
  /** Moves a proof photo out of the cache (swept at start) into the outbox's own folder. */
  keepPhoto(file: PhotoFile): PhotoFile;
  /** Deletes a photo the outbox kept (uploaded, refused or signed out). */
  dropPhoto(file: PhotoFile): void;
  /** Whether a kept photo is still there (the phone may evict caches to free space). */
  hasPhoto(file: PhotoFile): boolean;
}

/** A failure worth trying again: no answer, a timeout, or a server that is busy or down. */
export function retryable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.status === 0 ||
    error.status === 408 ||
    error.status === 425 ||
    error.status === 429 ||
    error.status >= 500
  );
}

/** The wait before the n-th retry: 5 s, doubling, at most a minute. */
export function backoffMs(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.max(attempts - 1, 0), 60_000);
}

const AFTER: Readonly<Record<QueuedEvent['type'], Job['status']>> = {
  arrived_at_pickup: 'AT_PICKUP',
  picked_up: 'PICKED_UP',
  arrived_at_dropoff: 'AT_DROPOFF',
  delivered: 'DELIVERED',
  delivery_failed: 'DELIVERY_FAILED',
};

const PROGRESS: readonly Job['status'][] = ['ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF'];

/**
 * Whether the server's job already shows the update: a send that timed out may have arrived, so
 * a repeat the server refuses as out of order is checked against the job before it counts as
 * refused.
 */
export function alreadyApplied(status: Job['status'], type: QueuedEvent['type']): boolean {
  const target = AFTER[type];
  if (target === 'DELIVERED' || target === 'DELIVERY_FAILED') return status === target;
  const at = PROGRESS.indexOf(status);
  return (at >= 0 && at >= PROGRESS.indexOf(target)) || status === 'DELIVERED';
}

/** The status the courier sees: the server's, moved on by the updates still waiting. */
export function shownStatus(status: Job['status'], waiting: readonly OutboxEntry[]): Job['status'] {
  return waiting.reduce<Job['status']>((current, entry) => AFTER[entry.event.type], status);
}

/** A refusal that may mean "already done": the caller fetches the job to find out. */
export function outOfOrder(error: unknown): boolean {
  return error instanceof ApiError && OUT_OF_ORDER.has(error.code);
}

const OUT_OF_ORDER = new Set([
  'delivery.invalid-transition',
  'delivery.event-not-allowed',
  'delivery.conflict',
  'delivery.moved-on',
]);

export interface Outbox {
  readonly snapshot: () => OutboxSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** Reads the queue kept from the last run; call once, before anything else. */
  readonly restore: () => Promise<void>;
  /** Queues an update; the same update for the same delivery is queued once. */
  readonly enqueue: (deliveryId: string, event: QueuedEvent) => Promise<void>;
  /** Sends what is waiting, in order, and stops at the first failure. One run at a time. */
  readonly drain: () => Promise<void>;
  /** The courier saw a refusal; it goes from the screen. */
  readonly dismiss: (deliveryId: string) => void;
  /** Forgets everything and deletes kept photos: sign-out. */
  readonly clear: () => Promise<void>;
}

interface Deps {
  readonly api: CourierApi;
  readonly clock: Clock;
  readonly storage: OutboxStorage;
  /** The server no longer accepts the session (401): the app signs out. */
  readonly onSessionRejected: () => void;
}

function sameUpdate(a: OutboxEntry, deliveryId: string, event: QueuedEvent): boolean {
  return a.deliveryId === deliveryId && a.event.type === event.type;
}

export function createOutbox({ api, clock, storage, onSessionRejected }: Deps): Outbox {
  let entries: readonly OutboxEntry[] = [];
  let refusals: readonly OutboxRefusal[] = [];
  let retryAt: number | null = null;
  let running: Promise<void> | null = null;
  // Advanced by clear() (sign-out): a send still in flight from before stops and is forgotten.
  let generation = 0;
  let snapshot: OutboxSnapshot = { entries, refusals, retryAt };
  const listeners = new Set<() => void>();

  const publish = () => {
    snapshot = { entries, refusals, retryAt };
    for (const listener of listeners) listener();
  };
  const persist = async (next: readonly OutboxEntry[]) => {
    entries = next;
    publish();
    await storage.save(next);
  };

  const refuse = async (entry: OutboxEntry, error: ApiError) => {
    // Every later update of that delivery depended on this one: they go too.
    const dropped = entries.filter((item) => item.deliveryId === entry.deliveryId);
    for (const item of dropped) dropPhotoOf(item);
    refusals = [
      ...refusals.filter((item) => item.deliveryId !== entry.deliveryId),
      { deliveryId: entry.deliveryId, error },
    ];
    await persist(entries.filter((item) => item.deliveryId !== entry.deliveryId));
  };

  const dropPhotoOf = (entry: OutboxEntry) => {
    if (entry.event.type === 'delivered' && entry.event.proof.kind === 'photo-file') {
      storage.dropPhoto(entry.event.proof.file);
    }
  };

  /** The entry being sent is always the first; enqueue only appends and clear empties. */
  const isHead = (entry: OutboxEntry) =>
    entries[0] !== undefined && sameUpdate(entries[0], entry.deliveryId, entry.event);
  const withoutHead = (entry: OutboxEntry) => (isHead(entry) ? entries.slice(1) : entries);

  /** Sends the first entry; returns once it is on the server (sent now, or already there). */
  const send = async (entry: OutboxEntry, started: number): Promise<void> => {
    let event = entry.event;
    if (event.type === 'delivered' && event.proof.kind === 'photo-file') {
      const file = event.proof.file;
      // Evicted by the phone: the server never had it, so the courier takes it again.
      if (!storage.hasPhoto(file)) throw new ApiError(410, 'delivery.proof-photo-unknown');
      const { photoRef } = await api.uploadProofPhoto(entry.deliveryId, file);
      const uploaded: QueuedEvent = { ...event, proof: { kind: 'photo', photoRef } };
      event = uploaded;
      if (started !== generation) return;
      // The reference replaces the file in the queue before the file goes (security review L2).
      if (isHead(entry)) await persist([{ ...entries[0]!, event: uploaded }, ...entries.slice(1)]);
      storage.dropPhoto(file);
    }
    if (started !== generation) return;
    try {
      await api.recordEvent(entry.deliveryId, toJobEvent(event));
    } catch (error) {
      if (error instanceof ApiError && OUT_OF_ORDER.has(error.code)) {
        const job = await api.job(entry.deliveryId);
        if (alreadyApplied(job.status, event.type)) return;
      }
      throw error;
    }
  };

  const run = async () => {
    const started = generation;
    while (entries.length > 0) {
      const entry = entries[0]!;
      try {
        await send(entry, started);
        if (started !== generation) return;
        await persist(withoutHead(entry));
      } catch (error) {
        if (started !== generation) return;
        if (error instanceof ApiError && error.status === 401) {
          retryAt = null;
          publish();
          onSessionRejected();
          return;
        }
        if (retryable(error)) {
          if (isHead(entry)) {
            const attempts = entries[0]!.attempts + 1;
            await persist([{ ...entries[0]!, attempts }, ...entries.slice(1)]);
            retryAt = clock.now() + backoffMs(attempts);
          }
          publish();
          return;
        }
        // A missing photo is not retryable: it was refused as unknown above.
        await refuse(
          entry,
          error instanceof ApiError ? error : new ApiError(0, 'outbox.unexpected'),
        );
      }
    }
    retryAt = null;
    publish();
  };

  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async restore() {
      entries = await storage.load().catch(() => []);
      retryAt = entries.length > 0 ? clock.now() : null;
      publish();
    },
    async enqueue(deliveryId, event) {
      if (entries.some((item) => sameUpdate(item, deliveryId, event))) return;
      const kept: QueuedEvent =
        event.type === 'delivered' && event.proof.kind === 'photo-file'
          ? { ...event, proof: { kind: 'photo-file', file: storage.keepPhoto(event.proof.file) } }
          : event;
      refusals = refusals.filter((item) => item.deliveryId !== deliveryId);
      retryAt = clock.now() + backoffMs(1);
      await persist([...entries, { deliveryId, event: kept, queuedAt: clock.now(), attempts: 0 }]);
    },
    drain() {
      running ??= run().finally(() => {
        running = null;
      });
      return running;
    },
    dismiss(deliveryId) {
      refusals = refusals.filter((item) => item.deliveryId !== deliveryId);
      publish();
    },
    async clear() {
      generation += 1;
      for (const entry of entries) dropPhotoOf(entry);
      refusals = [];
      retryAt = null;
      await persist([]);
    },
  };
}

export function toJobEvent(event: QueuedEvent): JobEvent {
  if (event.type !== 'delivered') return event;
  if (event.proof.kind !== 'photo') throw new Error('upload the photo first');
  return {
    type: 'delivered',
    proof: event.proof,
    ...(event.temperatureCelsius === undefined
      ? {}
      : { temperatureCelsius: event.temperatureCelsius }),
  };
}
