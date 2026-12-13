import {
  err,
  parseId,
  type CallContext,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { SettingsDomainError } from '../domain/errors';
import { SettingsPendingClash } from './ports';

/** A refused settings request: a stable code callers match on, and a message for people. */
export interface SettingsFailure {
  readonly code: string;
  readonly message?: string;
  readonly [detail: string]: unknown;
}

/**
 * Runs domain code and turns a broken rule into an `err` (with the configuration issues of an
 * invalid value), a row changed meanwhile into `settings.conflict` and a second pending
 * change of a section into `settings.change-pending`. Anything else is rethrown.
 */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, SettingsFailure>>,
): Promise<Result<T, SettingsFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SettingsDomainError) {
      return err({
        code: error.code,
        message: error.message,
        ...(error.issues === undefined ? {} : { issues: error.issues }),
      });
    }
    if (error instanceof StaleAggregateError) {
      return err({ code: 'settings.conflict', message: 'Changed meanwhile: read it again' });
    }
    if (error instanceof SettingsPendingClash) {
      return err({
        code: 'settings.change-pending',
        message: 'This page already has a change waiting for approval',
      });
    }
    throw error;
  }
}

/** The refusal of an actor of the wrong population, after the gate admitted its keys. */
export const ACCESS_DENIED: SettingsFailure = Object.freeze({ code: 'access.denied' });

export const CHANGE_NOT_FOUND: SettingsFailure = Object.freeze({
  code: 'settings.change-not-found',
});

/** The account of a signed-in admin, or null for any other actor. */
export function adminOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

/** An id from a path, checked. Throws `validation.failed`. */
export function idOf<B extends string>(value: unknown, path: string): Id<B> {
  const parsed = typeof value === 'string' ? parseId(value) : null;
  if (parsed === null || !parsed.ok) {
    throw new SettingsDomainError('validation.failed', `${path} must be an id`);
  }
  return parsed.value as Id<B>;
}
