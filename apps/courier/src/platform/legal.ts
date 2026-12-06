import Constants from 'expo-constants';

/**
 * The privacy policy of the Market this build serves (`fleet.courierApp.privacyPolicyUrl` in
 * config/markets/<CODE>.json), written into the build by app.config.ts: the stores want it
 * reachable before sign-in, so it cannot come from the signed-in settings call. Only https.
 */
export function privacyPolicyUrl(
  extra: Readonly<Record<string, unknown>> | undefined = Constants.expoConfig?.extra,
): string | null {
  const url = extra?.privacyPolicyUrl;
  return typeof url === 'string' && /^https:\/\/[^\s]+$/.test(url) ? url : null;
}
