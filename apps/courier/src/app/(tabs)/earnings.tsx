import { Redirect, useRouter } from 'expo-router';
import { useSession } from '../../providers';
import { EarningsScreen } from '../../screens/EarningsScreen';

export default function EarningsRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <EarningsScreen
      onStatements={() => router.push('/statements')}
      onDelivery={(id) => router.push({ pathname: '/delivery-pay/[id]', params: { id } })}
    />
  );
}
