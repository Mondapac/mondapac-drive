/**
 * What billing reads of a Market (config `billing` and the core fields): the currency fees are
 * in, the zone periods are read in, the label of the tax inside a fee, and the share of the fee
 * a cancellation costs by the status it was cancelled from (basis points; absent: nothing).
 */
export interface MarketBillingSettings {
  readonly currency: string;
  readonly timezone: string;
  readonly taxLabel: string;
  readonly cancellationFeeBps: Readonly<Record<string, number | undefined>>;
}
