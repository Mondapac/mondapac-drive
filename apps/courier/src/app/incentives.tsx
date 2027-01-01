import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { IncentivesScreen } from '../incentives/IncentivesScreen';
import { useSession } from '../providers';

export default function IncentivesRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <IncentivesScreen
      focused={focused}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
