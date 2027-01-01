import { Redirect, useRouter } from 'expo-router';
import { AccountScreen } from '../../account/AccountScreen';
import { useSession } from '../../providers';

export default function AccountRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <AccountScreen
      onOpenShifts={() => router.push('/shifts')}
      onOpenOpenShifts={() => router.push('/open-shifts')}
      onOpenIncentives={() => router.push('/incentives')}
    />
  );
}
