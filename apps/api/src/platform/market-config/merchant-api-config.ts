import { z } from 'zod';

// The `merchantApi` section of a Market file, owned by the merchant-api module (public API v1
// and store plugins, package 104): whether the API answers, sign-up, request limits, how long
// idempotency keys live, page sizes, the sandbox, the plugins offered and the hosts webhooks may
// go to. Everything but `sandbox.allowed` and `sandbox.courierAccountId` is a run-time setting
// (Settings > Merchant API). Optional: a Market without it has the API switched off.

const hostName = z
  .string()
  .min(1)
  .max(253)
  .regex(
    /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u,
  );

export const merchantApiSchema = z
  .strictObject({
    enabled: z.boolean(),
    openSignUp: z.boolean(),
    defaultRequestsPerMinute: z.number().int().min(1).max(10_000),
    maxRequestsPerMinute: z.number().int().min(1).max(10_000),
    idempotencyHours: z.number().int().min(1).max(168),
    defaultPageSize: z.number().int().min(1).max(100),
    maxPageSize: z.number().int().min(1).max(100),
    sandbox: z.strictObject({
      /**
       * File only: this Market may be a sandbox (a sandbox stack, never a live one). A live
       * Market's file says false, so no run-time change can simulate couriers there.
       */
      allowed: z.boolean(),
      enabled: z.boolean(),
      /** File only: the seeded courier account the simulator records as assigned. */
      courierAccountId: z.uuid().optional(),
    }),
    plugins: z.strictObject({ shopify: z.boolean(), woocommerce: z.boolean() }),
    /** Hosts (and their sub-domains) webhooks may go to; empty: any public host. */
    webhookHosts: z.array(hostName).max(50),
  })
  .refine((api) => api.defaultRequestsPerMinute <= api.maxRequestsPerMinute, {
    message: 'defaultRequestsPerMinute must not exceed maxRequestsPerMinute',
    path: ['defaultRequestsPerMinute'],
  })
  .refine((api) => api.defaultPageSize <= api.maxPageSize, {
    message: 'defaultPageSize must not exceed maxPageSize',
    path: ['defaultPageSize'],
  })
  .refine((api) => api.sandbox.allowed || !api.sandbox.enabled, {
    message: 'sandbox.enabled needs sandbox.allowed',
    path: ['sandbox', 'enabled'],
  });

export type MerchantApiConfig = z.infer<typeof merchantApiSchema>;
