import type { ExpoConfig } from 'expo/config';
import { withGradleProperties, type ConfigPlugin } from 'expo/config-plugins';
import pkg from './package.json';
import { privacyPolicyFrom, resolveRelease } from './release/release-config.ts';
import en from './src/i18n/en.json';

// The build's variant, version, API and Market come from its environment (eas.json profiles,
// EAS environment variables, or the CI job): see RELEASE.md. The permission texts come from the
// translation file, like every other piece of copy.
// The app's TypeScript has no Node types (React Native code must not lean on them); this file
// alone runs in Node, so it declares the two it uses.
declare const __dirname: string;
declare function require(id: 'node:fs'): {
  existsSync: (path: string) => boolean;
  readFileSync: (path: string, encoding: 'utf8') => string;
};

const { existsSync, readFileSync } = require('node:fs');
const marketFile = (code: string) => `${__dirname}/../../config/markets/${code}.json`;
const release = resolveRelease(process.env, pkg.version, (code) => existsSync(marketFile(code)));
// The Market's courier privacy policy, linked before sign-in (store rules); none in a demo.
const privacyPolicyUrl =
  release.marketId && existsSync(marketFile(release.marketId))
    ? privacyPolicyFrom(JSON.parse(readFileSync(marketFile(release.marketId), 'utf8')))
    : undefined;
const easProjectId = process.env.EAS_PROJECT_ID?.trim();
// Android's map is Google Maps and needs a key restricted to this app; without one the app shows
// no map on Android (iOS uses Apple Maps, which needs none).
const androidMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();

const config: ExpoConfig = {
  name: `${en.app.name}${release.nameSuffix}`,
  slug: 'mondapac-drive-courier',
  scheme: 'mondapac-courier',
  version: release.version,
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './store/assets/icon.png',
  ios: {
    bundleIdentifier: release.applicationId,
    buildNumber: String(release.buildNumber),
    supportsTablet: false,
    infoPlist: {
      UIBackgroundModes: ['location'],
      ITSAppUsesNonExemptEncryption: false,
    },
    // Apple's privacy manifest: the "required reason" APIs React Native and Expo use, and what
    // the app collects (store/data-safety.md has the matching App Privacy answers).
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
          NSPrivacyAccessedAPITypeReasons: ['C617.1'],
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
          NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
          NSPrivacyAccessedAPITypeReasons: ['E174.1'],
        },
      ],
      NSPrivacyCollectedDataTypes: [
        'NSPrivacyCollectedDataTypePreciseLocation',
        'NSPrivacyCollectedDataTypePhotosorVideos',
        'NSPrivacyCollectedDataTypeEmailAddress',
        'NSPrivacyCollectedDataTypeUserID',
        'NSPrivacyCollectedDataTypeOtherUserContent',
      ].map((type) => ({
        NSPrivacyCollectedDataType: type,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
      })),
    },
  },
  android: {
    package: release.applicationId,
    versionCode: release.buildNumber,
    // The Night Drive mark (store/assets-src/make-icons.cjs); monochrome for themed icons.
    adaptiveIcon: {
      foregroundImage: './store/assets/adaptive-icon.png',
      monochromeImage: './store/assets/adaptive-monochrome.png',
      backgroundColor: '#0E1311',
    },
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'CAMERA',
    ],
    blockedPermissions: ['RECORD_AUDIO'],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    [
      'expo-splash-screen',
      { image: './store/assets/splash.png', imageWidth: 200, backgroundColor: '#0E1311' },
    ],
    // Offer pushes: the status-bar icon must be white on transparent; tinted Night Drive mint.
    ['expo-notifications', { icon: './store/assets/notification-icon.png', color: '#2BD48F' }],
    [
      'expo-location',
      {
        locationAlwaysAndWhenInUsePermission: en.permissions.location.iosAlways,
        locationWhenInUsePermission: en.permissions.location.iosWhenInUse,
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission: en.permissions.camera.ios,
        recordAudioAndroid: false,
      },
    ],
    ['react-native-maps', androidMapsKey ? { androidGoogleMapsApiKey: androidMapsKey } : {}],
  ],
  experiments: { typedRoutes: true },
  extra: {
    androidMaps: Boolean(androidMapsKey),
    ...(privacyPolicyUrl ? { privacyPolicyUrl } : {}),
    ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
  },
  ...(process.env.EAS_OWNER?.trim() ? { owner: process.env.EAS_OWNER.trim() } : {}),
};

/**
 * Expo's Android template turns on R8 for release builds, and R8 broke the WorkManager database
 * that androidx.startup creates before any app code runs: every release APK closed at once.
 * Release builds stay unminified; the emulator launch check in courier-preview.yml proves each
 * APK opens.
 */
const withoutReleaseMinify: ConfigPlugin = (base) =>
  withGradleProperties(base, (mod) => {
    const key = 'android.enableMinifyInReleaseBuilds';
    mod.modResults = mod.modResults.filter(
      (item) => !(item.type === 'property' && item.key === key),
    );
    mod.modResults.push({ type: 'property', key, value: 'false' });
    return mod;
  });

export default withoutReleaseMinify(config);
