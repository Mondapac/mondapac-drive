import { err, parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { AgentsDomainError } from '../domain/errors';

/** A refused agent-hub request: a stable code callers match on, and a message for people. */
export interface AgentsFailure {
  readonly code: string;
  readonly message?: string;
  readonly [detail: string]: unknown;
}

/**
 * Runs domain code and turns a broken domain rule into an `err`, and a row another request
 * changed meanwhile into `agents.conflict` (409: read again and retry). Anything else is
 * rethrown.
 */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, AgentsFailure>>,
): Promise<Result<T, AgentsFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AgentsDomainError) {
      return err({ code: error.code, message: error.message });
    }
    if (error instanceof StaleAggregateError) {
      return err({ code: 'agents.conflict', message: 'Changed meanwhile: read it again' });
    }
    throw error;
  }
}

/** The refusal of an actor of the wrong population, after the gate admitted its keys. */
export const ACCESS_DENIED: AgentsFailure = Object.freeze({ code: 'access.denied' });

export const notFound = (
  what: 'agent' | 'code' | 'referral' | 'statement' | 'thread' | 'flag',
): AgentsFailure => Object.freeze({ code: `agents.${what}-not-found` });

/** Page sizes of every list: 1 to 100, default 50. */
export const MAX_PAGE = 100;
export const DEFAULT_PAGE = 50;

/** A list's `limit` and `cursor`, checked. Throws `validation.failed`. */
export function pageOf(input: { readonly limit?: unknown; readonly cursor?: unknown }): {
  readonly limit: number;
  readonly after?: string;
} {
  const limit = input.limit ?? DEFAULT_PAGE;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new AgentsDomainError('validation.failed', `limit must be 1 to ${MAX_PAGE}`);
  }
  const cursor = input.cursor;
  if (cursor === undefined || cursor === null || cursor === '') return { limit };
  if (typeof cursor !== 'string' || !/^[0-9a-f-]{36}$/.test(cursor)) {
    throw new AgentsDomainError('validation.failed', 'cursor is malformed');
  }
  return { limit, after: cursor };
}

/** A page of items with an opaque cursor: the last item's id when a further page exists. */
export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

/** Builds a page from `limit + 1` rows read. */
export function pageFrom<R extends { readonly id: string }, T>(
  rows: readonly R[],
  limit: number,
  view: (row: R) => T,
): Page<T> {
  const shown = rows.slice(0, limit);
  return {
    items: shown.map(view),
    nextCursor: rows.length > limit ? (shown[shown.length - 1]?.id ?? null) : null,
  };
}

/** An id from a path or a body, checked. Throws `validation.failed`. */
export function idOf<B extends string>(value: unknown, path: string): Id<B> {
  const parsed = typeof value === 'string' ? parseId(value) : null;
  if (parsed === null || !parsed.ok) {
    throw new AgentsDomainError('validation.failed', `${path} must be an id`);
  }
  return parsed.value as Id<B>;
}
