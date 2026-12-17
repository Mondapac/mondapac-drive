import { z } from 'zod';
import { ROUTE_KINDS } from '../ai/catalogue/route-catalogue';

// The `ai` section of a Market file, owned by platform/ai (handoff 84; Drive ADR-0002): where a
// model may process the Market's data (file only), and the AI settings an admin changes in the
// panel (Settings > AI): the emergency stop, each capability's switch, the budget caps and the
// model of each task type. Everything starts off: no capability is on and every cap is 0, so
// nothing is spent until an admin sets a cap and turns a capability on (owner decision
// 2026-12-16). Kept in its own file so this section changes without touching the others.

/** `<module>.<name>` in kebab-case, as a capability id. */
const CAPABILITY_ID =
  /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)*$/;
const capabilityId = z.string().max(100).regex(CAPABILITY_ID, 'must be a capability id');
/** A cloud region (`ap-southeast-2`) or a provider's residency area (OpenAI `au`). */
const REGION = /^(?:[a-z]{2}(?:-[a-z]+)+-\d|[a-z]{2})$/;
const FAMILY = /^[a-z0-9][a-z0-9.-]{0,39}$/;
/** A route catalogue id (`bedrock-mantle/anthropic.claude-haiku-5-5`). */
const ROUTE_ID = /^[a-z][a-z-]*\/[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;

/** US micro-dollars (1e-6 USD), whole, at most 10,000 USD: a bound against a typo. */
export const MAX_AI_CAP_MICRO_USD = 10_000_000_000;
const microUsd = z.number().int().min(0).max(MAX_AI_CAP_MICRO_USD);

/** Where a model may process the Market's data (file only, never a panel setting). */
const routingSchema = z.strictObject({
  /**
   * `in-market-region`: a route is usable when its recorded processing region is one of
   * `regions` (AU, Privacy Act), or when an admin allows its route kind outside them
   * (`ai.outsideRegion`, ADR-0003).
   */
  dataResidency: z.enum(['in-market-region']),
  regions: z
    .array(z.string().regex(REGION, 'must be a region such as ap-southeast-2 or au'))
    .max(5),
});

const capsSchema = z.strictObject({
  /** The Market's day and month (Market time zone), all capabilities together. 0: nothing. */
  marketDayMicroUsd: microUsd.default(0),
  marketMonthMicroUsd: microUsd.default(0),
  /** Each capability's own day cap, by capability id. A capability without one: 0, nothing. */
  capabilityDayMicroUsd: z
    .record(capabilityId, microUsd)
    .refine((caps) => Object.keys(caps).length <= 20, 'at most 20 capabilities')
    .default({}),
});

const modelsSchema = z.strictObject({
  /**
   * The model families of the `write` task type in the order to try, at most 3: each must be a
   * family of the checked-in route catalogue (checked by the settings rule in
   * market-overrides.ts). Empty: the task type has no route, so its capabilities are off.
   */
  write: z
    .array(z.string().regex(FAMILY, 'must be a model family'))
    .max(3)
    .refine((list) => new Set(list).size === list.length, 'each model once')
    .default([]),
});

export const aiSchema = z.strictObject({
  routing: routingSchema,
  /** The emergency stop: every AI capability of the Market off at once. */
  stopped: z.boolean().default(false),
  /** Each capability's switch, by capability id: true is on. Absent: off. */
  capabilities: z
    .record(capabilityId, z.boolean())
    .refine((switches) => Object.keys(switches).length <= 20, 'at most 20 capabilities')
    .default({}),
  caps: capsSchema.default({
    marketDayMicroUsd: 0,
    marketMonthMicroUsd: 0,
    capabilityDayMicroUsd: {},
  }),
  models: modelsSchema.default({ write: [] }),
  /**
   * The route kinds an admin allows to process the Market's data outside `routing.regions`
   * (Settings > AI, package 85, ADR-0003); the panel shows each route's location next to it.
   */
  outsideRegion: z
    .array(z.enum(ROUTE_KINDS))
    .refine((list) => new Set(list).size === list.length, 'each route kind once')
    .default([]),
  /**
   * Per capability, the catalogue routes to try in order, at most 3 (Settings > AI, package 85):
   * each must be a row of the checked-in catalogue (checked by the settings rule). A capability
   * without a list uses `models` of its task type.
   */
  routes: z
    .record(
      capabilityId,
      z
        .array(z.string().regex(ROUTE_ID, 'must be a route id'))
        .max(3)
        .refine((list) => new Set(list).size === list.length, 'each route once'),
    )
    .refine((routes) => Object.keys(routes).length <= 20, 'at most 20 capabilities')
    .default({}),
});

export type AiMarketConfig = z.infer<typeof aiSchema>;
