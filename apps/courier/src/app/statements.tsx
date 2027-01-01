import { Redirect, useRouter } from 'expo-router';
import { StatementsScreen } from '../earnings/StatementsScreen';
import { useSession } from '../providers';

export default function StatementsRoute() {
  const router = useRouter();
  const { session } = useSession();
  if (!session) return <Redirect href="/sign-in" />;
  return (
    <StatementsScreen
      onBack={() => router.back()}
      onDelivery={(id) => router.push({ pathname: '/delivery-pay/[id]', params: { id } })}
    />
  );
}
