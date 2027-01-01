import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import { DeliveryFeedbackView } from './delivery-card.tsx';
import type { Names } from './parts.tsx';
import { FEEDBACK_KEYS, type DeliveryFeedback } from './types.ts';

/** The delivery page's feedback card; nothing without `feedback.feedback.view`. */
export async function DeliveryFeedbackCard({
  deliveryId,
  keys,
  courierNames,
  zone,
}: {
  readonly deliveryId: string;
  readonly keys: ReadonlySet<string>;
  readonly courierNames: Names;
  readonly zone: string;
}) {
  if (!keys.has(FEEDBACK_KEYS.view)) return null;
  const read = await serverGet<DeliveryFeedback>(`feedback/admin/deliveries/${deliveryId}`, {
    timeoutMs: 2500,
  });
  return (
    <DeliveryFeedbackView
      feedback={read.kind === 'ok' ? read.body : null}
      courierNames={courierNames}
      zone={zone}
    />
  );
}
