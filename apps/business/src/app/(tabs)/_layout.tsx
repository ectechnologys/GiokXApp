import { Redirect, Tabs } from 'expo-router';
import { CalendarDays } from 'lucide-react-native';
import { useSession } from '@/lib/session';
import { c } from '@/lib/theme';

export default function TabsLayout() {
  const { session, ready } = useSession();
  if (ready && !session) return <Redirect href="/sign-in" />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.ink,
        tabBarInactiveTintColor: c.faint,
        // One page for now (Chats joins it later): no tab bar.
        tabBarStyle: { display: 'none' },
        tabBarLabelStyle: { fontSize: 11 },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Schedule', tabBarIcon: ({ color }) => <CalendarDays color={color} size={22} /> }} />
    </Tabs>
  );
}
