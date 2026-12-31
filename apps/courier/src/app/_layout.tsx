import '../location/register-task';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { I18nManager } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { courierApi } from '../api';
import { currentLocale } from '../i18n';
import { systemClock } from '../platform/clock/clock';
import { purgeProofPhotoCache } from '../pod/photo';
import { MessagePushRouter } from '../push/MessagePushRouter';
import { AppProviders, createQueryClient, useSession } from '../providers';
import { PrefsProvider } from '../prefs/PrefsProvider';
import { SafetyHost } from '../safety/SafetyHost';
import { useTheme } from '../ui/theme';

// A right-to-left language mirrors the layout. React Native applies a change on the next start,
// which is when a new device language takes effect anyway.
const rightToLeft = currentLocale().direction === 'rtl';
if (I18nManager.isRTL !== rightToLeft) {
  I18nManager.allowRTL(rightToLeft);
  I18nManager.forceRTL(rightToLeft);
}

/** Dispatch's message pushes: a tap opens the messages screen from wherever the app is. */
function MessagePushHost() {
  const router = useRouter();
  const { session } = useSession();
  return <MessagePushRouter signedIn={session !== null} onOpen={() => router.push('/messages')} />;
}

export default function RootLayout() {
  const [queryClient] = useState(createQueryClient);
  useEffect(purgeProofPhotoCache, []);
  return (
    <SafeAreaProvider>
      {/* Outside AppProviders, so the courier's light or dark choice reaches the whole app. */}
      <PrefsProvider>
        <AppProviders api={courierApi()} clock={systemClock} queryClient={queryClient}>
          <Themed />
        </AppProviders>
      </PrefsProvider>
    </SafeAreaProvider>
  );
}

function Themed() {
  const palette = useTheme();
  return (
    <>
      <StatusBar style={palette.scheme === 'dark' ? 'light' : 'dark'} />
      <MessagePushHost />
      <SafetyHost />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: palette.background },
        }}
      />
    </>
  );
}
