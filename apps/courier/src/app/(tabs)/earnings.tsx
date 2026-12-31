import { Redirect } from 'expo-router';
import { useSession } from '../../providers';
import { EarningsScreen } from '../../screens/EarningsScreen';

export default function EarningsRoute() {
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return <EarningsScreen />;
}
