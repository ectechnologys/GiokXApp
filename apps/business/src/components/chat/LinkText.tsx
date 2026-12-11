// Message text with any http(s) address turned into a tappable link (web
// LinkText) — so a location pin sent as a Google Maps link opens Maps. The last
// character may not be punctuation, so "…/page, thanks" keeps the comma out.
// "@Name" mentions are drawn bold; "@Everyone" gets a soft highlight too.
import { createContext, useContext, type ReactNode } from 'react';
import { Linking, Text } from 'react-native';

const URL_RE = /(https?:\/\/[^\s<>"']*[^\s<>"'.,!?;:)\]])/g;

export type MentionStyle = { re: RegExp | null; me: RegExp | null };
/** Set by the conversation: which "@…" are mentions in it. */
export const MentionContext = createContext<MentionStyle | null>(null);

/** Every word of a mention starts with a capital: "@ali bakar" → "@Ali Bakar". */
const titleCase = (s: string) => s.replace(/(^|[\s@])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

function withMentions(p: string, key: number, mention: MentionStyle | null, color?: string): ReactNode {
  if (!mention?.re || !p.includes('@')) return p;
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of p.matchAll(new RegExp(mention.re.source, mention.re.flags))) {
    const at = m.index ?? 0;
    if (at > last) out.push(p.slice(last, at));
    const isMe = !!mention.me && new RegExp(`^${mention.me.source}$`, mention.me.flags.replace('g', '')).test(m[0]);
    out.push(
      <Text key={`${key}-${at}`} style={[{ fontWeight: '700' }, color ? { color } : null, isMe && { backgroundColor: 'rgba(255,196,0,0.28)' }]}>
        {titleCase(m[0])}
      </Text>,
    );
    last = at + m[0].length;
  }
  if (!out.length) return p;
  if (last < p.length) out.push(p.slice(last));
  return out;
}

export function LinkText({ text, mentionColor }: { text: string; mentionColor?: string }) {
  const mention = useContext(MentionContext);
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((p, i) => (i % 2 === 1
        ? <Text key={i} style={{ textDecorationLine: 'underline' }} onPress={() => { void Linking.openURL(p).catch(() => {}); }}>{p}</Text>
        : p ? <Text key={i}>{withMentions(p, i, mention, mentionColor)}</Text> : null))}
    </>
  );
}
