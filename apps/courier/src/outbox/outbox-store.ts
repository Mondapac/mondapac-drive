import { Directory, File, Paths } from 'expo-file-system';
import { z } from 'zod';
import type { PhotoFile } from '../api/client';
import { discardPhoto } from '../pod/photo';
import { secureStorage } from '../session/secure-storage';
import type { OutboxEntry, OutboxStorage } from './outbox';

/**
 * The queue lives in the platform keystore with the session (it names deliveries and may hold a
 * failure note); a waiting proof photo lives in the app's own documents folder, outside the
 * cache that is swept at start, until it is uploaded or the courier signs out.
 */
const QUEUE_KEY = 'mondapac.courier.outbox';
const PHOTO_FOLDER = 'outbox-photos';

const photoFile = z.object({ uri: z.string().min(1), mimeType: z.literal('image/jpeg') });
const queuedEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('arrived_at_pickup') }),
  z.object({ type: z.literal('picked_up'), temperatureCelsius: z.number().optional() }),
  z.object({ type: z.literal('arrived_at_dropoff') }),
  z.object({
    type: z.literal('delivered'),
    proof: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('photo-file'), file: photoFile }),
      z.object({ kind: z.literal('photo'), photoRef: z.string().min(1) }),
    ]),
    temperatureCelsius: z.number().optional(),
  }),
  z.object({
    type: z.literal('delivery_failed'),
    reason: z.string().min(1),
    details: z.string().optional(),
  }),
]);
const queue = z.array(
  z.object({
    deliveryId: z.string().min(1),
    event: queuedEvent,
    queuedAt: z.number(),
    attempts: z.number().int().min(0),
  }),
);

function photoFolder(): Directory {
  return new Directory(Paths.document, PHOTO_FOLDER);
}

export const deviceOutboxStorage: OutboxStorage = {
  async load() {
    const stored = await secureStorage.get(QUEUE_KEY);
    if (!stored) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(stored);
    } catch {
      parsed = undefined;
    }
    const result = queue.safeParse(parsed);
    // A queue this version cannot read is dropped rather than half-sent.
    return result.success ? (result.data as readonly OutboxEntry[]) : [];
  },
  async save(entries) {
    if (entries.length === 0) await secureStorage.remove(QUEUE_KEY);
    else await secureStorage.set(QUEUE_KEY, JSON.stringify(entries));
  },
  keepPhoto(file: PhotoFile): PhotoFile {
    try {
      const folder = photoFolder();
      if (!folder.exists) folder.create({ intermediates: true });
      const source = new File(file.uri);
      source.moveSync(folder);
      return { uri: source.uri, mimeType: file.mimeType };
    } catch {
      // No file system (the web preview) or the move failed: the photo stays where it was.
      return file;
    }
  },
  dropPhoto(file: PhotoFile) {
    discardPhoto(file.uri);
  },
};

/** Deletes every photo the outbox kept: sign-out, and a start with an empty queue. */
export function purgeOutboxPhotos(): void {
  try {
    const folder = photoFolder();
    if (folder.exists) folder.delete();
  } catch {
    // As with the proof-photo cache: the sweep never blocks the app.
  }
}

/** A queue in memory, for tests and the web preview. */
export function memoryOutboxStorage(initial: readonly OutboxEntry[] = []): OutboxStorage & {
  readonly saved: () => readonly OutboxEntry[];
} {
  let saved = initial;
  return {
    load: () => Promise.resolve(saved),
    save: (entries) => {
      saved = entries;
      return Promise.resolve();
    },
    keepPhoto: (file) => file,
    dropPhoto: (file) => discardPhoto(file.uri),
    saved: () => saved,
  };
}
