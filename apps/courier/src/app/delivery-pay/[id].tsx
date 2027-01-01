import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { DeliveryPayScreen } from '../../earnings/DeliveryPayScreen';
import { useSession } from '../../providers';

export default function DeliveryPayRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useSession();
  if (!session) return <Redirect href="/sign-in" />;
  return <DeliveryPayScreen deliveryId={id} onBack={() => router.back()} />;
}
