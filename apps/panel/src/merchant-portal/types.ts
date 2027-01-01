// The merchant portal's API shapes (package 106 contract: docs of the package, "HTTP contract").
// Amounts are minor units as decimal text with an ISO 4217 currency; instants are ISO 8601 UTC.
import type { DeliveryStatus, MoneyBody, Vehicle } from '../ops/types.ts';

export type { DeliveryStatus, MoneyBody, Vehicle };

export interface MerchantSession {
  readonly accountId: string;
  readonly displayName: string;
  readonly email: string;
  readonly timezone: string | null;
  readonly locale: string | null;
  readonly csrfToken: string;
  readonly merchantId: string;
  readonly role: string;
  /** The account has a second factor enrolled. */
  readonly secondFactor: boolean;
}

export type SignUpMode = 'closed' | 'invite' | 'approval' | 'open';
export type SecondFactorMode = 'off' | 'optional' | 'required';

export interface PublicConfig {
  readonly signUpMode: SignUpMode;
  readonly businessNumber: { readonly kind: 'abn' | 'none'; readonly required: boolean };
  readonly secondFactor: SecondFactorMode;
}

export type MerchantState =
  'pending-verification' | 'pending-approval' | 'active' | 'suspended' | 'declined';

export interface Features {
  readonly bulkImport: boolean;
  readonly scheduledOrders: boolean;
  readonly apiKeys: boolean;
  readonly webhooks: boolean;
  readonly plugins: boolean;
  readonly billing: boolean;
}

export interface MerchantMe {
  readonly merchant: {
    readonly id: string;
    readonly name: string;
    readonly state: MerchantState;
    readonly businessNumber: string | null;
    readonly contactPhone?: string | null;
    readonly declineReason?: string | null;
    readonly createdAt: string;
  };
  readonly role: string | null;
  readonly features: Features;
  readonly limits: { readonly maxImportRows?: number; readonly maxTeamMembers?: number };
}

export interface Stop {
  readonly address: string;
  readonly postcode: string;
  readonly point?: { readonly lat: number; readonly lng: number };
  readonly suburb?: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly notes?: string;
}

export interface Parcel {
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
}

export interface Quote {
  readonly vehicle: Vehicle;
  readonly distanceMetres: number;
  readonly distanceEstimated: boolean;
  readonly total: MoneyBody;
  readonly tax: MoneyBody;
}

export interface Window {
  readonly start: string;
  readonly end: string;
}

export interface TimelineEntry {
  readonly status?: DeliveryStatus;
  readonly event?: string;
  readonly at: string;
  readonly reason?: string | null;
}

export interface Delivery {
  readonly id: string;
  readonly number: number | null;
  readonly externalReference: string;
  readonly status: DeliveryStatus;
  readonly mode: 'on_demand' | 'scheduled';
  readonly window: Window | null;
  readonly pickup: Stop;
  readonly dropoff: Stop;
  readonly parcel: Parcel;
  readonly quote: Quote;
  readonly createdAt: string;
  readonly history: readonly TimelineEntry[];
  /** The portal's additions to the v1 shape. */
  readonly timeline?: readonly TimelineEntry[];
  readonly trackingUrl?: string | null;
}

export interface DeliverySummaryRow {
  readonly id: string;
  readonly number: number | null;
  readonly externalReference: string;
  readonly status: DeliveryStatus;
  readonly mode: 'on_demand' | 'scheduled';
  readonly pickupPostcode: string;
  readonly dropoffPostcode: string;
  readonly total: MoneyBody;
  readonly createdAt: string;
}

export interface DeliveryPage {
  readonly data: readonly DeliverySummaryRow[];
  readonly next_cursor?: string | null;
  readonly nextCursor?: string | null;
}

export interface Proof {
  readonly method: 'pin' | 'photo' | null;
  readonly deliveredAt: string;
  readonly attempt: number;
  readonly temperatureCelsius: number | null;
}

export interface TeamMember {
  readonly accountId: string;
  readonly displayName: string | null;
  readonly email: string;
  readonly role: string | null;
  readonly state: 'active' | 'disabled' | 'unverified';
  readonly lastSignInAt: string | null;
}

export interface TeamInvitation {
  readonly id?: string;
  readonly invitationId?: string;
  readonly email: string;
  readonly role: string | null;
  readonly state?: 'pending' | 'expired';
  readonly expiresAt?: string | null;
}

export interface Team {
  readonly members: readonly TeamMember[];
  readonly invitations: readonly TeamInvitation[];
}

export interface ApiKeyRow {
  readonly keyId?: string;
  readonly id?: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastSeenAt?: string | null;
  readonly expiresAt?: string | null;
}

export const WEBHOOK_EVENTS = [
  'delivery.booked',
  'delivery.status-changed',
  'delivery.cancelled',
] as const;

export interface WebhookRow {
  readonly id: string;
  readonly url: string;
  readonly eventTypes: readonly string[];
  readonly status: 'active' | 'disabled';
}

/** A list answer as `{data}` (v1) or `{items}` (identity). */
export interface ListAnswer<T> {
  readonly data?: readonly T[];
  readonly items?: readonly T[];
}
export const listOf = <T>(answer: ListAnswer<T>): readonly T[] => answer.data ?? answer.items ?? [];
