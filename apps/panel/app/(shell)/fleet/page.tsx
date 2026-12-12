import { redirect } from 'next/navigation';
import { fleetRedirect } from '../../../src/couriers/fleet-redirect.ts';

/** The fleet list moved into the courier roster (package 66): the old tabs and cursors map over. */
export default async function FleetPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(fleetRedirect(await searchParams));
}
