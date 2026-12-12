import type { CourierSummary } from '../fleet/types.ts';
import { shortId } from '../shared/short-id.ts';
import { ageSeconds, tagOf } from './presence.ts';
import type { RosterRow } from './roster-table.tsx';

/**
 * The roster's rows for the browser: the courier's name (a short id when the session may not read
 * names), the tag, and the two ages in whole seconds. `pings` is null when the ping column is
 * hidden (no tracking key); a courier without a fresh ping then has no age.
 */
export function rosterRows(
  items: readonly CourierSummary[],
  names: ReadonlyMap<string, string>,
  pings: ReadonlyMap<string, number> | null,
  nowMs: number,
  courierLabel: (id: string) => string,
): readonly RosterRow[] {
  return items.map((courier) => {
    const tag = tagOf(courier);
    return {
      id: courier.id,
      name: names.get(courier.accountId) ?? courierLabel(shortId(courier.id)),
      tag,
      employment: courier.employmentType,
      coldChain: courier.coldChainCapable,
      vehicles: courier.activeVehicles,
      area: courier.serviceAreaCode,
      pingAge: pings?.get(courier.accountId) ?? null,
      idleFor: tag === 'idle' ? ageSeconds(courier.idleSince, nowMs) : null,
      toReview: courier.documentsToReview,
    };
  });
}
