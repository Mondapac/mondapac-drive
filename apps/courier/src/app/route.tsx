import { Redirect, useRouter } from 'expo-router';
import { useSession } from '../providers';
import { RouteScreen } from '../screens/RouteScreen';

export default function RouteRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <RouteScreen
      onOpenJob={(id) => router.push({ pathname: '/job/[id]', params: { id } })}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
