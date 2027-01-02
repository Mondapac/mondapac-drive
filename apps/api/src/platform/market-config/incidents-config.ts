import { z } from 'zod';

// The `incidents` section of a Market file, owned by the incidents module (handoff 92): which
// incident types are taken and how soon each must be resolved, where reports may come from, and
// the money limits of an incident's outcome (a credit to the merchant, an adjustment of the
// courier's balance). Every value is a panel setting (Settings > Incidents, two admins: it moves
// money limits). Kept in its own file so this section changes without touching the others.

/** The incident types (the incidents module's domain list; a spec keeps them equal). */
export const INCIDENT_TYPE_CODES = [
  'damaged',
  'missing-item',
  'not-received',
  'late',
  'cold-chain-breach',
  'courier-conduct',
  'recipient-conduct',
  'vehicle-accident',
  'safety',
] as const;

/** Where a report may come from besides the panel, which always may. */
export const INCIDENT_SOURCE_CODES = ['courier', 'merchant', 'tracking'] as const;

/** One type: taken or not, and the hours from the report to its due time. */
const typeSchema = z.strictObject({
  enabled: z.boolean(),
  /** 1 hour to 30 days. */
  slaHours: z.number().int().min(1).max(720),
});

/** Minor units of the Market's currency, at most 1,000,000.00: a bound against a typo. */
const minor = z.number().int().min(0).max(100_000_000);

export const incidentsSchema = z
  .strictObject({
    /** Every type, each once. */
    types: z.strictObject(
      Object.fromEntries(INCIDENT_TYPE_CODES.map((code) => [code, typeSchema])) as Record<
        (typeof INCIDENT_TYPE_CODES)[number],
        typeof typeSchema
      >,
    ),
    /** Which outside sources may open an incident (the panel always may). */
    sources: z.strictObject(
      Object.fromEntries(INCIDENT_SOURCE_CODES.map((code) => [code, z.boolean()])) as Record<
        (typeof INCIDENT_SOURCE_CODES)[number],
        z.ZodBoolean
      >,
    ),
    credit: z.strictObject({
      /** The most one incident may credit the merchant. 0: incidents credit nothing. */
      maxAmount: minor,
      /** A credit above this waits for a second admin's approval. */
      approvalThreshold: minor,
    }),
    courierAdjustment: z.strictObject({
      /** The largest adjustment of a courier's balance an incident may record, either way. */
      maxAmount: minor,
    }),
  })
  .refine((section) => section.credit.approvalThreshold <= section.credit.maxAmount, {
    message: 'credit.approvalThreshold must not be above credit.maxAmount',
    path: ['credit', 'approvalThreshold'],
  });

export type IncidentsConfig = z.infer<typeof incidentsSchema>;
