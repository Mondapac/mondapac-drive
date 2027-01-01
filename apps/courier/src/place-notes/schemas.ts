import { z } from 'zod';

/** The places module's courier responses (`/places/courier/...`), checked like every API answer. */

export const PLACE_STOPS = ['pickup', 'dropoff'] as const;
export type PlaceStop = (typeof PLACE_STOPS)[number];

const instant = z.iso.datetime({ offset: true });

const placeNote = z.object({
  id: z.string().min(1),
  body: z.string(),
  createdAt: instant,
  mine: z.boolean(),
});
export type PlaceNote = z.infer<typeof placeNote>;

const learnedPin = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  source: z.enum(['learned', 'corrected']),
});

const place = z.object({
  id: z.string().min(1),
  building: z.string().nullable(),
  entrance: z.string().nullable(),
  parking: z.string().nullable(),
  /** The code itself only comes from a reveal. */
  hasAccessCode: z.boolean(),
  pin: learnedPin.nullable(),
  notes: z.array(placeNote),
});
export type Place = z.infer<typeof place>;

export const stopPlace = z.object({
  stop: z.enum(PLACE_STOPS),
  place: place.nullable(),
  lowConfidence: z.boolean(),
  notesEnabled: z.boolean(),
  accessCodesEnabled: z.boolean(),
  maxNoteLength: z.number().int().positive(),
  autoArrival: z.object({
    mode: z.enum(['off', 'shadow', 'on']),
    arrivedAt: instant.nullable(),
    undoUntil: instant.nullable(),
  }),
});
export type StopPlace = z.infer<typeof stopPlace>;

/** `POST .../access-code/reveal`: null when there is none or codes are off. Never cached. */
export const revealedCode = z.object({ accessCode: z.string().nullable() });
export type RevealedCode = z.infer<typeof revealedCode>;

/** What a courier adds about a stop: at least one field; null clears it. */
export interface PlaceNoteInput {
  readonly body?: string;
  readonly entrance?: string | null;
  readonly parking?: string | null;
  readonly accessCode?: string | null;
}

/**
 * "The pin is wrong, I am at the right spot". The server takes the courier's live position; a
 * point sent with it is only checked against that.
 */
export interface PinInput {
  readonly lat?: number;
  readonly lng?: number;
  readonly accuracyM?: number;
}
