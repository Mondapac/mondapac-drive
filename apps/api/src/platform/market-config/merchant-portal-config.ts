import { z } from 'zod';

// The `merchantPortal` section of a Market file (package 106): how outside stores join, sign in
// and what the portal offers them. Everything but `businessNumber` is a run-time setting
// (Settings > Merchant portal). Optional: a Market without it has the portal closed.

export const SIGN_UP_MODES = ['closed', 'invite', 'approval', 'open'] as const;
export const SECOND_FACTOR_MODES = ['off', 'optional', 'required'] as const;
export const BUSINESS_NUMBER_KINDS = ['abn', 'none'] as const;

export const merchantPortalSchema = z.strictObject({
  signUpMode: z.enum(SIGN_UP_MODES),
  secondFactor: z.enum(SECOND_FACTOR_MODES),
  businessNumberRequired: z.boolean(),
  features: z.strictObject({
    bulkImport: z.boolean(),
    scheduledOrders: z.boolean(),
    apiKeys: z.boolean(),
    webhooks: z.boolean(),
    plugins: z.boolean(),
    billing: z.boolean(),
  }),
  maxImportRows: z.number().int().min(1).max(1000),
  /** Rows one store may import an hour, dry runs included. */
  importRowsPerHour: z.number().int().min(1).max(100_000),
  verifyLinkHours: z.number().int().min(1).max(72),
  inviteLinkHours: z.number().int().min(1).max(168),
  maxTeamMembers: z.number().int().min(1).max(200),
  /** File only: how a business number is checked, and the translation key of its label. */
  businessNumber: z.strictObject({
    kind: z.enum(BUSINESS_NUMBER_KINDS),
    label: z.string().regex(/^[a-zA-Z][a-zA-Z0-9.-]{0,63}$/u),
  }),
});

export type MerchantPortalConfig = z.infer<typeof merchantPortalSchema>;

/** A Market without the section: the portal is closed. */
export const MERCHANT_PORTAL_CLOSED: MerchantPortalConfig = Object.freeze({
  signUpMode: 'closed',
  secondFactor: 'off',
  businessNumberRequired: false,
  features: Object.freeze({
    bulkImport: false,
    scheduledOrders: false,
    apiKeys: false,
    webhooks: false,
    plugins: false,
    billing: false,
  }),
  maxImportRows: 200,
  importRowsPerHour: 2000,
  verifyLinkHours: 24,
  inviteLinkHours: 72,
  maxTeamMembers: 20,
  businessNumber: Object.freeze({ kind: 'none', label: 'businessNumber' }),
});
