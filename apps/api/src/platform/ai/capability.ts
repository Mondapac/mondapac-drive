/**
 * What a module declares about one AI capability (ADR-0002 of Drive, "AI as an assistive
 * capability"; a lite copy of the marketplace's `platform/ai/capability.ts`). The owning module
 * defines its specs and registers them at boot with `registerCapabilities`; the gateway only
 * validates them. This file calls no model.
 */

/**
 * Who calls a capability. Drive has admin capabilities only (the panel, on a click) and may add
 * system ones; there is no courier, recipient or merchant audience (owner decision 2026-12-16).
 */
export const CAPABILITY_AUDIENCES = ['admin', 'system'] as const;
export type CapabilityAudience = (typeof CAPABILITY_AUDIENCES)[number];

/** The task type its routes are chosen for: Drive's capabilities write a short text. */
export const CAPABILITY_TASKS = ['write'] as const;
export type CapabilityTask = (typeof CAPABILITY_TASKS)[number];

/**
 * The categories of data a capability may send to a model, the only ones the owner approved
 * (2026-12-16: non-personal operational data only). `ops-report-aggregates`: a report's counts,
 * rates, minutes and reason counts, by service area; no money, seller, courier or recipient.
 * `delivery-timeline`: one delivery's statuses and their times, the suburbs, the vehicle type, the
 * service level targets and the reason codes; no name, phone, address, coordinates, PIN, photo,
 * note or person's id. A new category needs a new owner decision and an amending ADR.
 */
export const AI_DATA_CATEGORIES = ['ops-report-aggregates', 'delivery-timeline'] as const;
export type AiDataCategory = (typeof AI_DATA_CATEGORIES)[number];

export interface CapabilitySpec {
  /** `<owner module>.<name>`, lowercase kebab-case parts, for example `reporting.ops-summary`. */
  readonly id: string;
  /** Who calls it; the gateway refuses a caller of another population. */
  readonly audience: CapabilityAudience;
  readonly task: CapabilityTask;
  /** The gateway refuses a request it takes to be larger (two characters a token). */
  readonly maxInputTokens: number;
  /** A request asking for more output is cut to this. */
  readonly maxOutputTokens: number;
  /** The longest one `run` may take; a caller may only shorten it. */
  readonly timeoutMs: number;
  /** The version of the capability's fixed instructions, kept with nothing else (for review). */
  readonly promptVersion: string;
  /** Every category of data its requests carry, at least one, each once. */
  readonly dataCategories: readonly AiDataCategory[];
}

const ID =
  /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)*$/;
const PROMPT_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const positiveInt = (value: unknown, max: number): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max;

/** Why a spec is invalid, or null when it is valid. Checked once, at registration. */
export function capabilitySpecProblem(spec: unknown): string | null {
  if (typeof spec !== 'object' || spec === null) return 'a spec is an object';
  const s = spec as Partial<Record<keyof CapabilitySpec, unknown>> & { tools?: unknown };
  if (typeof s.id !== 'string' || !ID.test(s.id)) {
    return 'the id is "<module>.<name>" in kebab-case';
  }
  if (!(CAPABILITY_AUDIENCES as readonly unknown[]).includes(s.audience)) return 'unknown audience';
  if (!(CAPABILITY_TASKS as readonly unknown[]).includes(s.task)) return 'unknown task';
  if (!positiveInt(s.maxInputTokens, 100_000)) return 'maxInputTokens is 1 to 100,000';
  if (!positiveInt(s.maxOutputTokens, 4_000)) return 'maxOutputTokens is 1 to 4,000';
  if (!positiveInt(s.timeoutMs, 60_000)) return 'timeoutMs is 1 to 60,000';
  if (typeof s.promptVersion !== 'string' || !PROMPT_VERSION.test(s.promptVersion)) {
    return 'promptVersion is 1 to 64 of A-Z a-z 0-9 . _ -';
  }
  if (
    !Array.isArray(s.dataCategories) ||
    s.dataCategories.length === 0 ||
    new Set(s.dataCategories).size !== s.dataCategories.length ||
    !s.dataCategories.every((category) =>
      (AI_DATA_CATEGORIES as readonly unknown[]).includes(category),
    )
  ) {
    return 'dataCategories is one or more known categories, each once';
  }
  // R9: no tools at all in Drive (the page supplies the input); a spec cannot ask for them.
  if (s.tools !== undefined) return 'a Drive capability has no tools (R9)';
  return null;
}
