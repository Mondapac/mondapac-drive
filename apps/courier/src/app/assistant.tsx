import { Redirect, useRouter } from 'expo-router';
import { HelpScreen } from '../assistant/HelpScreen';
import { useSession } from '../providers';

export default function AssistantRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <HelpScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />
  );
}
