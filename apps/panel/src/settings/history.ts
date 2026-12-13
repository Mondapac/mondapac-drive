import type { SettingChange } from './types.ts';

/** The leaves a change set, as `path` to value; empty for a change back to the defaults. */
export function changedPaths(change: SettingChange): readonly string[] {
  return change.values === null ? [] : Object.keys(change.values);
}

/** Who did it, as the page says it: the signed-in admin is "you". */
export function whoKey(accountId: string | null, self: string): 'you' | 'other' | 'nobody' {
  if (accountId === null) return 'nobody';
  return accountId === self ? 'you' : 'other';
}
