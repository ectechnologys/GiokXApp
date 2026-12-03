// The dark membership-card background (web AccountHero): hero gradient, two
// soft accent orbs, a faded dot grid and the tenant-name watermark. Drop it as
// the first child of any dark card that has overflow: 'hidden'.
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Mask, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';

import { tenant } from '@/config/tenant';
import { accent, heroColors } from '@/lib/theme';

export function HeroBackground({ watermark = true }: { watermark?: boolean }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none"
      onLayout={e => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <LinearGradient colors={heroColors} locations={[0, 0.45, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {/* Web: two accent orbs (blur-3xl) whose centres sit inside the card —
          420 px at -top-32/-right-24, 360 px at -bottom-32/-left-24 — and a
          22 px dot grid faded out by an ellipse mask (black 30% → clear 75%). */}
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id="o1" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={accent} stopOpacity={0.22} />
            <Stop offset="0.37" stopColor={accent} stopOpacity={0.21} />
            <Stop offset="0.68" stopColor={accent} stopOpacity={0.11} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="o2" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={accent} stopOpacity={0.12} />
            <Stop offset="0.3" stopColor={accent} stopOpacity={0.115} />
            <Stop offset="0.64" stopColor={accent} stopOpacity={0.06} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
          <Pattern id="dots" width={22} height={22} patternUnits="userSpaceOnUse">
            <Circle cx={11} cy={11} r={1} fill="#fff" fillOpacity={0.18} />
          </Pattern>
          <RadialGradient id="fade" cx="50%" cy="50%" rx="50%" ry="50%" fx="50%" fy="50%">
            <Stop offset="0.3" stopColor="#fff" stopOpacity={1} />
            <Stop offset="0.75" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
          <Mask id="dotMask" x="0" y="0" width="100%" height="100%">
            <Rect width="100%" height="100%" fill="url(#fade)" />
          </Mask>
        </Defs>
        {box.w > 0 && <>
          <Circle cx={box.w - 114} cy={82} r={310} fill="url(#o1)" />
          <Circle cx={84} cy={box.h - 52} r={280} fill="url(#o2)" />
        </>}
        <Rect width="100%" height="100%" fill="url(#dots)" opacity={0.18} mask="url(#dotMask)" />
      </Svg>
      {watermark && <Text style={styles.watermark} numberOfLines={1} ellipsizeMode="clip">{tenant.name}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  watermark: { position: 'absolute', bottom: -16, right: 0, width: 1400, textAlign: 'right', paddingRight: 24, fontSize: 110, lineHeight: 110, fontWeight: '900', letterSpacing: -5.5, color: 'rgba(255,255,255,0.035)' },
});
