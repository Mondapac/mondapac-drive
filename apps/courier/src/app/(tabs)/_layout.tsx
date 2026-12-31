import { Tabs } from 'expo-router';
import { TabBar } from '../../ui/TabBar';

/**
 * The four tabs every driver app has at the bottom: home (map and offers), earnings, inbox and
 * account. A job, a route, shifts and onboarding open over them as full screens.
 */
export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="earnings" />
      <Tabs.Screen name="messages" />
      <Tabs.Screen name="account" />
    </Tabs>
  );
}
