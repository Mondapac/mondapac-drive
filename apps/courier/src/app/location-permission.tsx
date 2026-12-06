import { useRouter } from 'expo-router';
import { LocationPermissionScreen } from '../screens/LocationPermissionScreen';

export default function LocationPermissionRoute() {
  const router = useRouter();
  return (
    <LocationPermissionScreen
      // The courier came here by tapping "Go online": once allowed, home carries that on.
      onGranted={() => router.navigate({ pathname: '/home', params: { goOnline: '1' } })}
      onCancel={() => router.back()}
    />
  );
}
