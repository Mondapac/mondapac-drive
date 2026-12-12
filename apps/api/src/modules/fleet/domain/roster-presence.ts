/**
 * Where a courier is on the roster (handoff 66): `online` (shift online, paused or on a
 * delivery), `busy` (an open job), `idle` (shift online and no open job) or `offline`. The
 * values overlap on purpose: a courier on a delivery is both online and busy.
 */
export const ROSTER_PRESENCES = ['online', 'busy', 'idle', 'offline'] as const;
export type RosterPresence = (typeof ROSTER_PRESENCES)[number];
