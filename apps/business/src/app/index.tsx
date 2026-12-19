import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { useSession } from '@/lib/session';

export default function Index() {
  const { session, admin, ready } = useSession();
  if (!ready) return <View />;
  return <Redirect href={session ? '/(tabs)' : admin ? '/admin' : '/sign-in'} />;
}
