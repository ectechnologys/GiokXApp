// Payment methods page, opened from the button under the membership card on
// Account: saved cards, make default, remove and Add a card.
import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PaymentMethods } from '@/components/account/PaymentMethods';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { bf } from '@/lib/theme';

export default function PaymentMethodsPage() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      <View style={[styles.head, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back} accessibilityLabel={t('Back')}>
          <ChevronLeft size={24} color={bf.ink} strokeWidth={2.2} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 32 + insets.bottom }]}>
        <Text style={styles.title} accessibilityRole="header">{t('Payment methods')}</Text>
        {session && <PaymentMethods token={session.token} />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 4, backgroundColor: bf.ground },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 28, fontWeight: '800', color: bf.ink, letterSpacing: -0.5, marginLeft: 4, marginBottom: 14 },
  body: { padding: 16, paddingTop: 0 },
});
