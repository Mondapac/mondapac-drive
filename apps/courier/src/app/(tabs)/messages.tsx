import { Redirect } from 'expo-router';
import { useSession } from '../../providers';
import { MessagesScreen } from '../../screens/MessagesScreen';

export default function MessagesRoute() {
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return <MessagesScreen />;
}
