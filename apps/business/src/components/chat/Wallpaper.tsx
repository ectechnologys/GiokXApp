// The web chat wallpaper (chatWorkspace.css --cw-pattern): dots, small chat
// bubbles and cleaning sparkles on a 140 px tile, over --cw-bg.
// A ready-drawn picture of the tile (assets/images/chat-wall@3x.png, made from
// the web pattern, ink #d8e2f0), repeated: drawing the pattern live redrew the
// whole screen on every frame of every move and made Android stutter.
import { memo } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';

import { cw } from '@/components/chatUi';
import { isDarkMode, useThemeMode } from '@/admin/theme/dark';

const TILE = require('../../../assets/images/chat-wall.png');
// The same tile in the web's dark colours (--cw-bg #0c121e, ink #1a2337).
const TILE_DARK = require('../../../assets/images/chat-wall-dark.png');
const SIZE = 140;

// Laid out as a grid of copies (all sharing one loaded picture): Android
// doesn't repeat an image by itself — it drew one tile in the corner.
export const Wallpaper = memo(function Wallpaper() {
  const { width, height } = useWindowDimensions();
  const cols = Math.ceil(width / SIZE);
  const rows = Math.ceil(height / SIZE);
  // The admin's dark mode (web --cw-pattern in .cw[data-cw-theme='dark']):
  // the dark tile. Never in the staff screens.
  const tile = isDarkMode(useThemeMode()) ? TILE_DARK : TILE;
  return (
    // Kept as one ready-drawn picture (it never changes): the chat slides
    // over it, and redrawing every tile on each frame cost slower phones frames.
    <View style={[StyleSheet.absoluteFill, styles.wrap]} renderToHardwareTextureAndroid>
      {Array.from({ length: rows }, (_, r) => (
        <View key={r} style={styles.row}>
          {Array.from({ length: cols }, (_, c) => <Image key={c} source={tile} style={styles.tile} fadeDuration={0} />)}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { backgroundColor: cw.bg, pointerEvents: 'none', overflow: 'hidden' },
  row: { flexDirection: 'row' },
  tile: { width: SIZE, height: SIZE },
});
