import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChatScreen } from '../../chat/ChatScreen';
import { useSession } from '../../providers';

export default function ChatRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <ChatScreen
      deliveryId={id}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
