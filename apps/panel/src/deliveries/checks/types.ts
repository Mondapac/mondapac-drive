// The API's answer for a delivery's return, multi-seller order and ID checks (package 102).

export interface DeliveryChecksBody {
  readonly kind: 'delivery' | 'return';
  readonly return?: {
    readonly type: string;
    readonly rmaReference?: string;
    readonly originalDeliveryId?: string;
    /** Minor units of the delivery's currency. */
    readonly fee: number;
  };
  readonly orderReference?: string;
  readonly orderParts: readonly {
    readonly deliveryId: string;
    readonly number?: number;
    readonly status: string;
  }[];
  readonly returns: readonly string[];
  readonly categories: readonly string[];
  readonly verification?: { readonly idRequired: boolean; readonly minimumAge: number | null };
  readonly checks: readonly IdCheck[];
}

export interface IdCheck {
  readonly id: string;
  readonly attempt: number;
  readonly courierId: string;
  readonly outcome: 'passed' | 'refused';
  readonly method: string;
  readonly documentType: string | null;
  readonly ageConfirmed: boolean | null;
  readonly documentLast4: string | null;
  readonly documentExpiry: string | null;
  readonly refusalReason: string | null;
  readonly hasImage: boolean;
  readonly at: string;
}

/** Whether the delivery has anything of package 102 to show. */
export function hasChecks(body: DeliveryChecksBody): boolean {
  return (
    body.kind === 'return' ||
    body.orderReference !== undefined ||
    body.returns.length > 0 ||
    body.categories.length > 0 ||
    body.checks.length > 0
  );
}
