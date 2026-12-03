// Card brand mark in the brand's own colours: Visa navy wordmark, Mastercard
// red / yellow circles, Amex blue box. Other brands get a neutral card icon.
import { CreditCard } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs } from 'react-native-svg';

import { cardBrand } from '@/lib/cards';
import { bf } from '@/lib/theme';

export function CardLogo({ brand }: { brand: string | null | undefined }) {
  const b = cardBrand(brand);
  if (b === 'Visa') {
    return <View style={s.box}><Text style={s.visa}>VISA</Text></View>;
  }
  if (b === 'Mastercard') {
    return (
      <View style={s.box}>
        <Svg width={32} height={20} viewBox="0 0 32 20">
          <Defs><ClipPath id="mcL"><Circle cx={11} cy={10} r={9} /></ClipPath></Defs>
          <Circle cx={11} cy={10} r={9} fill="#EB001B" />
          <Circle cx={21} cy={10} r={9} fill="#F79E1B" />
          <Circle cx={21} cy={10} r={9} fill="#FF5F00" clipPath="url(#mcL)" />
        </Svg>
      </View>
    );
  }
  if (b === 'Amex') {
    return <View style={[s.box, { backgroundColor: '#2E77BC', borderColor: '#2E77BC' }]}><Text style={s.amex}>AMEX</Text></View>;
  }
  return <View style={s.box}><CreditCard size={18} color={bf.muted} strokeWidth={2} /></View>;
}

const s = StyleSheet.create({
  box: { width: 48, height: 32, borderRadius: 7, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e3e0d8', alignItems: 'center', justifyContent: 'center' },
  visa: { fontSize: 14, fontWeight: '900', fontStyle: 'italic', color: '#1A1F71', letterSpacing: -0.3 },
  amex: { fontSize: 11, fontWeight: '900', color: '#fff', letterSpacing: 0.5 },
});
