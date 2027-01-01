import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSession } from '../../providers';
import { HomeScreen } from '../../screens/HomeScreen';

export default function HomeRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  const { goOnline } = useLocalSearchParams<{ goOnline?: string }>();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <HomeScreen
      onOpenJob={(id) => router.push({ pathname: '/job/[id]', params: { id } })}
      onOpenEarnings={() => router.navigate('/earnings')}
      onOpenShifts={() => router.push('/shifts')}
      onOpenOpenShifts={() => router.push('/open-shifts')}
      onOpenIncentives={() => router.push('/incentives')}
      onOpenMessages={() => router.navigate('/messages')}
      onOpenRoute={() => router.push('/route')}
      onNeedLocation={() => router.push('/location-permission')}
      onOfferPush={() => router.navigate('/home')}
      goOnline={goOnline === '1'}
      onWentOnline={() => router.setParams({ goOnline: undefined })}
    />
  );
}
