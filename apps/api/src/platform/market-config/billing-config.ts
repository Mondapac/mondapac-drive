import { z } from 'zod';

// The `billing` section of a Market file, owned by the billing module (package 67, settlement of
// delivery fees with the marketplace): the label of the tax inside each fee, and the share of the
// fee kept when a delivery is cancelled, by the status it was in. Kept in its own file so each
// module's section changes without touching the others.

/** The statuses a cancel may come from (the delivery module's event codes). */
const CANCELLABLE_STATUS_CODES = ['scheduled', 'dispatching', 'assigned', 'at-pickup'] as const;

const bps = z.number().int().min(0).max(10_000);

export const billingSchema = z.strictObject({
  /** What the tax inside a fee is called on a statement (`GST`, `VAT`). */
  taxLabel: z.string().min(1).max(16),
  /**
   * The share of the booked fee charged when a delivery is cancelled, in basis points, by the
   * status it was cancelled from. A status not listed costs nothing.
   */
  cancellationFeeBps: z.partialRecord(z.enum(CANCELLABLE_STATUS_CODES), bps),
});

export type BillingConfig = z.infer<typeof billingSchema>;
