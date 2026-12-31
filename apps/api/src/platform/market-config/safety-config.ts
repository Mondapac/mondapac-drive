import { z } from 'zod';

// The `safety` section of a Market file, owned by modules/safety (package 91): the emergency
// button, check-in timers, courier safety reports, unsafe zones, long-stop detection and the
// outside-light reminder of night drops. Every switch and number is a panel setting
// (Settings > Courier safety, `safety`; the reminder text is a recipient text, two admins).
// Features that act on people start in `shadow` (owner rule 2, handoff 89). Kept in its own file
// so this section changes without touching the others.

/** off: nothing; shadow: recorded for the panel only; on: acts. */
export const SAFETY_STATES = ['off', 'shadow', 'on'] as const;
const state = z.enum(SAFETY_STATES);
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const clock = z.string().regex(CLOCK, 'must be a time HH:MM');
const int = (min: number, max: number) => z.number().int().min(min).max(max);

const emergencySchema = z.strictObject({
  enabled: z.boolean().default(true),
  /** The number the courier app dials (file only, never a panel setting). */
  dialNumber: z
    .string()
    .regex(/^\+?\d{2,15}$/, 'must be a phone number')
    .default('112'),
  /** How often the app sends its position while on a job or in an emergency; 0: never. */
  heartbeatSeconds: int(0, 300).default(20),
  /** Who gets a mail when an alert opens (the ops on-call); empty: the panel only. */
  onCallEmails: z.array(z.email().max(254)).max(5).default([]),
});

const checkInSchema = z.strictObject({
  state: state.default('shadow'),
  /** Night in the Market's zone: from `nightStart` to `nightEnd` (may cross midnight). */
  nightStart: clock.default('20:00'),
  nightEnd: clock.default('06:00'),
  intervalMinutes: int(5, 120).default(15),
  graceMinutes: int(1, 60).default(5),
  /** A stop near a place ops flagged needs a check-in at any hour. */
  flaggedPlaces: z.boolean().default(true),
});

const reportsSchema = z.strictObject({
  enabled: z.boolean().default(true),
  /** How long a courier's "don't send me there again" lasts. */
  avoidDays: int(1, 3650).default(365),
  /** A stop this close to an avoided place counts as the place. */
  avoidRadiusMetres: int(10, 2000).default(75),
  /** last: the courier is offered the job only when nobody else is; exclude: never. */
  avoidMode: z.enum(['last', 'exclude']).default('last'),
  /** How long ops' flag of a place lasts, and its radius. */
  flagDays: int(1, 3650).default(180),
  flagRadiusMetres: int(10, 2000).default(75),
});

const zonesSchema = z.strictObject({
  enabled: z.boolean().default(true),
  /** The longest an unsafe zone may be set for. */
  maxHours: int(1, 720).default(72),
  /** Couriers this close to a zone get its notice. */
  noticeRadiusMetres: int(0, 50_000).default(2000),
});

const longStopSchema = z.strictObject({
  state: state.default('shadow'),
  /** No movement beyond `stillRadiusMetres` for this long counts as a stop. */
  stillMinutes: int(2, 120).default(12),
  stillRadiusMetres: int(10, 1000).default(60),
  /** Within this of the job's pickup or drop-off is an expected stop. */
  stopRadiusMetres: int(20, 2000).default(150),
  /** How long the courier has to answer "are you OK?" before ops are alerted. */
  answerMinutes: int(1, 60).default(5),
});

const nightDropSchema = z.strictObject({
  enabled: z.boolean().default(true),
  /** Added to the recipient's SMS for a drop-off at night (no link, no phone number). */
  text: z
    .string()
    .max(160)
    // Words and plain punctuation only: no digits, links, addresses, symbols or control or
    // direction characters, so the reminder cannot carry a phishing link or a phone number.
    .regex(/^[\p{L}\p{M} ,.'!?-]*$/u, 'must be words and plain punctuation only')
    .refine((text) => !/\p{L}\.\p{L}{2,}/u.test(text), 'must hold no web address')
    .default('Please turn on an outside light for your courier.'),
});

export const safetySchema = z
  .strictObject({
    emergency: emergencySchema.prefault({}),
    checkIn: checkInSchema.prefault({}),
    reports: reportsSchema.prefault({}),
    zones: zonesSchema.prefault({}),
    longStop: longStopSchema.prefault({}),
    nightDrop: nightDropSchema.prefault({}),
    /** Courier positions safety keeps (the latest only) are deleted after this many hours. */
    positionRetentionHours: int(1, 720).default(24),
  })
  .prefault({});

export type SafetyConfig = z.infer<typeof safetySchema>;
