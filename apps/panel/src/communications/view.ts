// Which list /communications shows, from the address and the admin's keys, and small display rules.

import { COMMS_PERMISSION } from './types.ts';

export type CommsTab = 'reports' | 'relays';

/** The tabs the admin's keys open, in order. */
export function tabsFor(keys: ReadonlySet<string>): readonly CommsTab[] {
  return [
    ...(keys.has(COMMS_PERMISSION.reportManage) ? (['reports'] as const) : []),
    ...(keys.has(COMMS_PERMISSION.relayManage) ? (['relays'] as const) : []),
  ];
}

export interface CommsView {
  readonly tab: CommsTab;
  /** False: the open items; true: the resolved or closed ones. */
  readonly done: boolean;
  readonly after: string | null;
}

/** The view an address asks for, limited to the allowed tabs; null when there is none. */
export function viewOf(
  params: Readonly<Record<string, string | string[] | undefined>>,
  tabs: readonly CommsTab[],
): CommsView | null {
  const tab = tabs.find((item) => item === params['tab']) ?? tabs[0];
  if (tab === undefined) return null;
  const after = params['after'];
  return {
    tab,
    done: params['show'] === 'done',
    after: typeof after === 'string' && after !== '' && after.length <= 200 ? after : null,
  };
}

/** The panel address of a view. */
export function hrefOf(tab: CommsTab, done = false, after: string | null = null): string {
  const query = new URLSearchParams({
    ...(tab === 'reports' ? {} : { tab }),
    ...(done ? { show: 'done' } : {}),
    ...(after === null ? {} : { after }),
  }).toString();
  return query === '' ? '/communications' : `/communications?${query}`;
}

/** The API read of a view. */
export function apiPathOf(view: CommsView): string {
  const status = view.done ? (view.tab === 'reports' ? 'resolved' : 'closed') : 'open';
  const after = view.after === null ? '' : `&after=${encodeURIComponent(view.after)}`;
  return `communications/admin/${view.tab}?status=${status}&limit=50${after}`;
}

/** A call's length as whole minutes and seconds. */
export function durationParts(seconds: number): { minutes: number; seconds: number } {
  return { minutes: Math.floor(seconds / 60), seconds: seconds % 60 };
}

export const RELAY_REASONS = ['provider-unavailable', 'masking-off', 'callback-forwarded'];

/** The most characters of a note on a report or relay request. */
export const NOTE_MAX = 500;

/** The body of a resolve or close: the note only when one was written. */
export function noteBody(note: string): { note?: string } {
  const text = note.trim();
  return text === '' ? {} : { note: text };
}
