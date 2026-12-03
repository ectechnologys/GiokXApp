// Premium gold fill for buttons and badges: a diagonal metallic gradient with
// a soft top sheen. Put it as the first child of a view styled with goldEdge
// (or any view with overflow: 'hidden'); the view's own radius clips it.
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

export const GOLD_INK = '#1c1917';

export function GoldFill() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={['#f1d892', '#d4b066', '#a8832f']} locations={[0, 0.55, 1]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={['rgba(255,255,255,0.38)', 'rgba(255,255,255,0)']}
        start={{ x: 0, y: 0 }} end={{ x: 0, y: 0.55 }} style={StyleSheet.absoluteFill} />
    </View>
  );
}

/** Border, clip and glow that go with GoldFill. */
export const goldEdge = {
  overflow: 'hidden' as const,
  borderWidth: 1,
  borderColor: 'rgba(255,236,190,0.6)',
  boxShadow: '0 8px 18px -8px rgba(168,131,47,0.75)',
};
