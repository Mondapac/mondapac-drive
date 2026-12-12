import { notFound, redirect } from 'next/navigation';
import { UUID } from '../../../../../src/ops/types.ts';

/** One courier's page moved to `/couriers/:courierId` (package 66). */
export default async function FleetCourierPage({
  params,
}: {
  readonly params: Promise<{ readonly courierId: string }>;
}) {
  const { courierId } = await params;
  if (!UUID.test(courierId)) notFound();
  redirect(`/couriers/${courierId.toLowerCase()}`);
}
