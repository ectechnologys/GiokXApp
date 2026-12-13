// The chat pieces copied from the customer app speak English phrases through
// t('…'); here they follow the staff app's EN / BM switch. The app's
// LangProvider tells this module which language is on (setChatLang).
import { useMemo, useSyncExternalStore } from 'react';
import type { StaffLang } from '@/lib/i18n';

const MS: Record<string, string> = {
  'Reply': 'Balas',
  'Copy': 'Salin',
  'Copied': 'Disalin',
  'Edit': 'Sunting',
  'Pin': 'Pin',
  'Unpin': 'Nyahpin',
  'Delete': 'Padam',
  'Choose how long your pin lasts': 'Pilih berapa lama pin anda kekal',
  'You can unpin at any time.': 'Anda boleh nyahpin pada bila-bila masa.',
  '24 hours': '24 jam',
  '7 days': '7 hari',
  '30 days': '30 hari',
  'Delete this message for everyone?': 'Padam mesej ini untuk semua orang?',
  'Replying to {name}': 'Membalas {name}',
  'Edit message': 'Sunting mesej',
  'Cancel edit': 'Batal sunting',
  'Cancel reply': 'Batal balasan',
  'Pinned message': 'Mesej dipin',
  'Pinned message {n} of {m}': 'Mesej dipin {n} daripada {m}',
  'Could not delete the message.': 'Tidak dapat memadam mesej.',
  'Could not pin the message.': 'Tidak dapat pin mesej.',
  'Could not unpin the message.': 'Tidak dapat nyahpin mesej.',
  'Could not edit the message.': 'Tidak dapat menyunting mesej.',
  'Search emoji': 'Cari emoji',
  'Clear search': 'Kosongkan carian',
  'No emoji found': 'Tiada emoji ditemui',
  'Recent': 'Terkini',
  'Smileys & people': 'Senyuman & orang',
  'Animals & nature': 'Haiwan & alam',
  'Food & drink': 'Makanan & minuman',
  'Activity': 'Aktiviti',
  'Travel & places': 'Perjalanan & tempat',
  'Objects': 'Objek',
  'Symbols': 'Simbol',
  'Flags': 'Bendera',
  'Everyone in this chat': 'Semua orang dalam sembang ini',
  'A message can only be edited within 15 minutes of sending it.': 'Mesej hanya boleh disunting dalam 15 minit selepas dihantar.',
  'A message can only be deleted within 2 days of sending it.': 'Mesej hanya boleh dipadam dalam 2 hari selepas dihantar.',
  'Attach a photo or file': 'Lampirkan foto atau fail',
  Attachment: 'Lampiran',
  Close: 'Tutup',
  'Couldn’t start recording. Please try again.': 'Tidak dapat mula merakam. Sila cuba lagi.',
  Customer: 'Pelanggan',
  'Delete recording': 'Padam rakaman',
  'Earlier message': 'Mesej terdahulu',
  Edited: 'Disunting',
  Emoji: 'Emoji',
  Message: 'Mesej',
  'Microphone not allowed — turn it on for this app in the phone’s Settings, then try again.': 'Mikrofon tidak dibenarkan — hidupkan untuk aplikasi ini dalam Tetapan telefon, kemudian cuba lagi.',
  'Not loaded': 'Tidak dimuatkan',
  'Not sent': 'Tidak dihantar',
  Office: 'Pejabat',
  Pause: 'Jeda',
  'Photo no longer available': 'Foto tidak lagi tersedia',
  Photo: 'Foto',
  'Play voice message': 'Main mesej suara',
  'Playback position': 'Kedudukan main balik',
  'Record voice message': 'Rakam mesej suara',
  'Send voice message': 'Hantar mesej suara',
  Send: 'Hantar',
  'Sending…': 'Menghantar…',
  'Starting microphone…': 'Memulakan mikrofon…',
  'Tap to retry': 'Ketik untuk cuba lagi',
  'This message was deleted': 'Mesej ini telah dipadam',
  Today: 'Hari Ini',
  'Too short — tap the mic and talk, then tap send.': 'Terlalu pendek — ketik mikrofon dan bercakap, kemudian ketik hantar.',
  'Type a message': 'Taip mesej',
  'View photo': 'Lihat foto',
  'View {n} more photos': 'Lihat {n} lagi foto',
  'Voice message': 'Mesej suara',
  Yesterday: 'Semalam',
  'You deleted this message': 'Anda telah memadam mesej ini',
  You: 'Anda',
  Team: 'Pasukan',
  Driver: 'Pemandu',
  'Photo library': 'Galeri foto',
  'Take photo': 'Ambil foto',
  'Photo access was not given.': 'Akses foto tidak diberi.',
  'Camera permission was not given.': 'Kebenaran kamera tidak diberi.',
  'No messages yet.': 'Belum ada mesej.',
  'Loading…': 'Memuatkan…',
  'Jump to latest': 'Ke mesej terkini',
  'Back to chats': 'Kembali ke sembang',
  'Chat isn’t available for this booking.': 'Sembang tidak tersedia untuk tempahan ini.',
  'This chat closed when the job was completed.': 'Sembang ini ditutup apabila kerja selesai.',
  'Chat opens when the team is on the job.': 'Sembang dibuka apabila pasukan sedang bekerja.',
  'No connection': 'Tiada sambungan',
  'No chats right now.': 'Tiada sembang buat masa ini.',
  'A job’s chat opens here while the team is on the job.': 'Sembang kerja dibuka di sini semasa pasukan sedang bekerja.',
  'Chats are off for your role.': 'Sembang tidak dibuka untuk peranan anda.',
  Chats: 'Sembang',
  All: 'Semua',
  Unread: 'Belum dibaca',
  Bookings: 'Tempahan',
  'Search name, phone or message': 'Cari nama, telefon atau mesej',
  'New group': 'Kumpulan baharu',
  'Edit group': 'Sunting kumpulan',
  'Delete group': 'Padam kumpulan',
  'Group name': 'Nama kumpulan',
  'e.g. Drivers only': 'cth. Pemandu sahaja',
  Members: 'Ahli',
  picked: 'dipilih',
  'you are always in': 'anda sentiasa ada',
  Everyone: 'Semua orang',
  'All drivers': 'Semua pemandu',
  'All cleaners': 'Semua pembersih',
  Clear: 'Kosongkan',
  Admin: 'Admin',
  Cancel: 'Batal',
  Save: 'Simpan',
  'Create group': 'Cipta kumpulan',
  'Could not save': 'Tidak dapat menyimpan',
  'Could not delete': 'Tidak dapat memadam',
  'Delete "{name}"? The group and all its messages are removed for everyone.': 'Padam "{name}"? Kumpulan dan semua mesejnya dibuang untuk semua orang.',
  'Say hello': 'Katakan helo',
  'Everyone in the team': 'Semua dalam pasukan',
  'team members': 'ahli pasukan',
  member: 'ahli',
  members: 'ahli',
  'Private chat': 'Sembang peribadi',
  'private chat': 'sembang peribadi',
  'Team group': 'Kumpulan pasukan',
  'no messages yet': 'belum ada mesej',
  'Loading chats…': 'Memuatkan sembang…',
  'No chats match': 'Tiada sembang sepadan',
  'You’re all caught up.': 'Semua sudah dibaca.',
  'No chats here yet.': 'Belum ada sembang di sini.',
  'Pin chat': 'Sematkan sembang',
  'Unpin chat': 'Nyahsemat sembang',
  Sunday: 'Ahad', Monday: 'Isnin', Tuesday: 'Selasa', Wednesday: 'Rabu', Thursday: 'Khamis', Friday: 'Jumaat', Saturday: 'Sabtu',
  January: 'Jan', February: 'Feb', March: 'Mac', April: 'Apr', May: 'Mei', June: 'Jun',
  July: 'Jul', August: 'Ogo', September: 'Sep', October: 'Okt', November: 'Nov', December: 'Dis',
  Sun: 'Ahd', Mon: 'Isn', Tue: 'Sel', Wed: 'Rab', Thu: 'Kha', Fri: 'Jum', Sat: 'Sab',
};
const EN_SHORT: Record<string, string> = {
  January: 'Jan', February: 'Feb', March: 'Mar', April: 'Apr', May: 'May', June: 'Jun',
  July: 'Jul', August: 'Aug', September: 'Sep', October: 'Oct', November: 'Nov', December: 'Dec',
};

let lang: StaffLang = 'en';
const subs = new Set<() => void>();
export function setChatLang(l: StaffLang) {
  if (l === lang) return;
  lang = l;
  subs.forEach((f) => f());
}
/** The customer app also has Chinese; the staff app never does. */
export const getLang = (): string => lang;

function say(l: StaffLang, text: string, vars?: Record<string, string | number>) {
  const raw = (l === 'ms' ? MS[text] : EN_SHORT[text]) ?? text;
  return vars ? raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`)) : raw;
}
export const t = (text: string, vars?: Record<string, string | number>) => say(lang, text, vars);

/** Same shape as the customer app's hook; redraws on a language switch. */
// A new t per language: the React compiler keeps a screen's translated text
// until t itself changes.
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useT() {
  const l = useSyncExternalStore(subscribe, () => lang);
  const tl = useMemo(() => (text: string, vars?: Record<string, string | number>) => say(l, text, vars), [l]);
  return { t: tl, lang: l };
}

/** "9:41 AM" / "09:41" from "H:MM". */
export function fmtTime(v: string | null | undefined, format: '12h' | '24h' = '12h'): string {
  if (!v) return '—';
  const [h, m] = v.split(':').map(Number);
  if (format === '24h') return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
