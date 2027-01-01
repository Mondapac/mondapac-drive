// Config `delivery.returns` (package 102), apart from the return rules so that the Market's
// delivery settings can name it without an import cycle.

/** One return type of the Market (config `delivery.returns.types.<code>`). */
export interface ReturnType {
  readonly enabled: boolean;
  /** Minor units of the Market's currency, stated the way the rate card states prices. */
  readonly fee: number;
}

/** Config `delivery.returns`. */
export interface ReturnsSettings {
  readonly enabled: boolean;
  readonly types: Readonly<Record<string, ReturnType>>;
  /** A return must be booked for a window (the customer is home), never on demand. */
  readonly scheduledOnly: boolean;
  /** A return of a delivery is booked at most this many days after it was delivered. */
  readonly maxDaysAfterDelivery: number;
}

export const NO_RETURNS: ReturnsSettings = Object.freeze({
  enabled: false,
  types: {},
  scheduledOnly: true,
  maxDaysAfterDelivery: 30,
});
