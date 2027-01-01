import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import { GeofenceSummaryView, SUMMARY_DAYS } from './geofence-summary.tsx';
import type { GeofenceSummary } from './types.ts';

export async function GeofenceSummaryCard() {
  const read = await serverGet<GeofenceSummary>(
    `places/admin/geofence-summary?days=${SUMMARY_DAYS}`,
    { timeoutMs: 2500 },
  );
  return (
    <div className="mb-4">
      <GeofenceSummaryView summary={read.kind === 'ok' ? read.body : null} />
    </div>
  );
}
