import { z } from 'zod';

// The `integrity` section of a Market file, owned by the integrity module (handoff 99): each
// fraud signal's switch (off, shadow, on) and score, the detectors' thresholds, and how long the
// data is kept. An admin changes every value in the panel (Settings > Integrity). Signals start
// in shadow (handoff 89 rule 2): recorded for tuning, no case, nobody affected. Kept in its own
// file so this section changes without touching the others.

/** The signal kinds, in the order the panel shows them (integrity/domain/signals.ts). */
export const INTEGRITY_SIGNAL_KINDS = [
  'mock-location',
  'device-tampered',
  'impossible-speed',
  'far-drop-off',
  'no-stop',
  'shared-device',
  'account-sharing',
  'boost-abuse',
  'tip-abuse',
  'repeated-not-delivered',
] as const;

/** The numbers of the section, each `integrity.<name>` in the settings, with its bounds. */
export const INTEGRITY_NUMBERS = {
  mockMinReadings: [1, 1000],
  maxSpeedKmh: [30, 1000],
  speedMinSeconds: [1, 600],
  dropOffMaxMetres: [20, 20_000],
  stopMinSeconds: [0, 1800],
  stopRadiusMetres: [10, 2000],
  lookbackMinutes: [1, 120],
  deviceWindowHours: [1, 720],
  maxDevicesPerCourier: [1, 20],
  boostWindowDays: [1, 90],
  boostMinCount: [1, 100],
  tipWindowDays: [1, 90],
  tipMinCount: [1, 100],
  notDeliveredWindowDays: [1, 180],
  notDeliveredMinCount: [2, 100],
  repeatHours: [1, 720],
  highScore: [1, 1000],
  photoProofDays: [1, 90],
  retentionDays: [7, 730],
} as const satisfies Readonly<Record<string, readonly [number, number]>>;
export type IntegrityNumber = keyof typeof INTEGRITY_NUMBERS;

const signalSchema = z.strictObject({
  mode: z.enum(['off', 'shadow', 'on']),
  /** What the signal adds to its case's score. */
  score: z.number().int().min(0).max(100),
});

const numbers = Object.fromEntries(
  Object.entries(INTEGRITY_NUMBERS).map(([name, [min, max]]) => [
    name,
    z.number().int().min(min).max(max),
  ]),
) as { [K in IntegrityNumber]: z.ZodNumber };

export const integritySchema = z
  .strictObject({
    signals: z.strictObject(
      Object.fromEntries(INTEGRITY_SIGNAL_KINDS.map((kind) => [kind, signalSchema])) as {
        [K in (typeof INTEGRITY_SIGNAL_KINDS)[number]]: typeof signalSchema;
      },
    ),
    ...numbers,
  })
  // Data is kept at least as long as a photo-proof decision runs (Hassan M3).
  .refine((section) => section.retentionDays >= section.photoProofDays, {
    message: 'retentionDays must be at least photoProofDays',
    path: ['retentionDays'],
  });

export type IntegrityMarketConfig = z.infer<typeof integritySchema>;
