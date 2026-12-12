import { UUID } from '../ops/types.ts';

/**
 * Where the old `/fleet?show=...&after=...` goes in the roster: applicants and expiring
 * documents have tabs of their own; the standing tabs become the All tab narrowed by status.
 * The old default was the applicants tab. A cursor is kept only for a tab that still pages.
 */
export function fleetRedirect(query: Record<string, string | string[] | undefined>): string {
  const show = typeof query['show'] === 'string' ? query['show'] : 'applicant';
  const params = new URLSearchParams();
  switch (show) {
    case 'expiring':
      params.set('tab', 'documents');
      break;
    case 'active':
    case 'suspended':
    case 'offboarded':
      params.set('tab', 'all');
      params.set('status', show);
      break;
    case 'all':
      params.set('tab', 'all');
      break;
    default:
      params.set('tab', 'applicants');
  }
  const after = query['after'];
  if (show !== 'expiring' && typeof after === 'string' && UUID.test(after)) {
    params.set('after', after.toLowerCase());
  }
  return `/couriers?${params.toString()}`;
}
