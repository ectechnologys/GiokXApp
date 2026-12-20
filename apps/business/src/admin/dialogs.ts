// The browser's confirm() and alert() from the web code, as phone dialogs.
import { Alert } from 'react-native';

/** OK / Cancel question; resolves true for OK. */
export function ask(message: string, okText = 'OK', cancelText = 'Cancel'): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert('', message, [
      { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
      { text: okText, onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

/** A notice with one OK button; resolves once it is closed. */
export function tell(message: string): Promise<void> {
  return new Promise((resolve) => {
    Alert.alert('', message, [{ text: 'OK', onPress: () => resolve() }], { cancelable: true, onDismiss: () => resolve() });
  });
}
