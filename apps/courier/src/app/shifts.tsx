import { Redirect, useRouter } from 'expo-router';
import { useSession } from '../providers';
import { ShiftsScreen } from '../screens/ShiftsScreen';

export default function ShiftsRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <ShiftsScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />
  );
}
