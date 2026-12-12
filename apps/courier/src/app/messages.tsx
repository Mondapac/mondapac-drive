import { Redirect, useRouter } from 'expo-router';
import { useSession } from '../providers';
import { MessagesScreen } from '../screens/MessagesScreen';

export default function MessagesRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <MessagesScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />
  );
}
