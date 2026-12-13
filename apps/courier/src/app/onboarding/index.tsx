import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { normalizeReferralCode } from '../../api/schemas';
import { useSession } from '../../providers';
import { OnboardingScreen } from '../../screens/onboarding/OnboardingScreen';

/** The gate after sign-in: a new courier sets up their account, an approved one goes home. */
export default function OnboardingRoute() {
  const router = useRouter();
  const { ready, session } = useSession();
  // An invitation link carries the agent's code: `/onboarding?ref=ABCD2345`.
  const { ref } = useLocalSearchParams<{ ref?: string | string[] }>();
  const referralCode = normalizeReferralCode(Array.isArray(ref) ? (ref[0] ?? '') : (ref ?? ''));
  const goHome = useCallback(() => router.replace('/home'), [router]);
  if (ready && !session) return <Redirect href="/sign-in" />;
  return <OnboardingScreen onReady={goHome} referralCode={referralCode ?? undefined} />;
}
