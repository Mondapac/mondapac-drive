import { Redirect, useRouter } from 'expo-router';
import { OpenShiftsScreen } from '../open-shifts/OpenShiftsScreen';
import { useSession } from '../providers';

export default function OpenShiftsRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <OpenShiftsScreen
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
