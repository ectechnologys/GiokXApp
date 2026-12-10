import { StyleSheet } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';

/**
 * A strip of the page's own colour behind the keyboard, moving with it.
 * The iPhone keyboard has rounded corners and floats a little off the
 * screen edges, so whatever lies under a page lifted by the keyboard (a
 * dark backdrop, the dark sign-in page) would show round it. Put it first
 * in the screen or modal, behind the content.
 */
export function KeyboardBacking({ color }: { color: string }) {
  const { height } = useReanimatedKeyboardAnimation();
  const style = useAnimatedStyle(() => ({ height: height.value < 0 ? -height.value + 60 : 0 }));
  return <Reanimated.View pointerEvents="none" style={[styles.backing, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  backing: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
