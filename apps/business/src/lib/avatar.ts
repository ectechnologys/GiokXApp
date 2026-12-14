// The staff member's own profile photo (staff-avatar, 2026-12-14), the same
// function the web staff page uses. Others see it on this person's private
// chat in their Chats list and its header (team-chat sends it with members).
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useState } from 'react';

import { filePart, postEarly } from '@/lib/chat';

type Reply = { ok: true; avatar_url: string | null };
const form = (action: string) => { const f = new FormData(); f.append('action', action); return f; };

/** Camera or gallery with the phone's own square crop, then a 512 px JPEG,
 *  or null if they backed out. */
export async function pickAvatar(source: 'camera' | 'library'): Promise<{ uri: string; name: string } | null> {
  const perm = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Camera permission was not given.' : 'Photo access was not given.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.[0]) return null;
  const a = r.assets[0];
  const ctx = ImageManipulator.manipulate(a.uri);
  // The crop is square already; centre-crop anyway in case a phone ignores it.
  const side = Math.min(a.width || 0, a.height || 0);
  if (side && a.width !== a.height) ctx.crop({ originX: (a.width - side) / 2, originY: (a.height - side) / 2, width: side, height: side });
  ctx.resize({ width: 512, height: 512 });
  const img = await (await ctx.renderAsync()).saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  return { uri: img.uri, name: `avatar-${Date.now()}.jpg` };
}

export const uploadAvatar = (token: string, f: { uri: string; name: string }) => {
  const body = form('upload');
  body.append('file', filePart(f));
  return postEarly<Reply>(token, body, 'staff-avatar').then((r) => r.avatar_url ?? null);
};
export const removeAvatar = (token: string) => postEarly<Reply>(token, form('remove'), 'staff-avatar').then(() => null);

// One copy for the whole app, kept while it runs.
let mine: { token: string; url: string | null } | null = null;
const listeners = new Set<() => void>();
export function setMyAvatar(token: string, url: string | null) {
  mine = { token, url };
  listeners.forEach((f) => f());
}

/** My photo address (null = none, undefined = not loaded yet). */
export function useMyAvatar(token: string | undefined): string | null | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    if (token && mine?.token !== token) {
      postEarly<Reply>(token, form('get'), 'staff-avatar')
        .then((r) => setMyAvatar(token, r.avatar_url ?? null))
        .catch(() => {});
    }
    return () => { listeners.delete(f); };
  }, [token]);
  return token && mine?.token === token ? mine.url : undefined;
}
