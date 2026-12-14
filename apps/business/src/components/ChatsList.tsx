// The Chats tab, as on the staff web page (StaffChatsView + ChatWorkspace):
// title and New group, search, All / Unread / Team / Bookings, then one list
// — the Team group pinned on top, my pins, then newest first. Team chats are
// the Team group, groups, the office and a private chat with each teammate;
// booking chats are the jobs whose chat is open.
import { Crown, Pin, Plus, Search, Users, X } from 'lucide-react-native';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ActionSheetIOS, Alert, type AlertButton, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ChatAvatar, cw } from '@/components/chatUi';
import { isMine, lastReal, quoteSnippet } from '@/components/chat/format';
import { GroupEditor } from '@/components/GroupEditor';
import type { StaffJob } from '@/lib/api';
import { readsSnapshot, readsSubscribe } from '@/lib/chat';
import { useChatStore } from '@/lib/chatStore';
import { useT } from '@/lib/chatText';
import {
  TEAM_GROUP_KEY, deleteGroup, dmKey, groupKey, officeKey, refreshThreads, saveGroup, savePins, teamUnread, useTeamStore, type TeamGroup,
} from '@/lib/teamChat';

type Channel = 'group' | 'person' | 'booking';
export interface Conv { id: string; name: string; channel: Channel; preview: string; at: string; unread: boolean; tags?: string[]; sub?: string; avatar?: string | null; member?: boolean }
type Filter = 'all' | 'unread' | 'team' | 'booking';

const daysAgo = (d: Date) => {
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return Math.round((start(new Date()) - start(d)) / 86_400_000);
};

export function ChatsList({ token, me, h24, jobs, onOpenBooking, onOpenTeam }: {
  token: string;
  me: { id: string; name: string };
  h24: boolean;
  jobs: StaffJob[];
  onOpenBooking: (j: StaffJob) => void;
  onOpenTeam: (c: Conv) => void;
}) {
  const { t } = useT();
  const store = useChatStore();
  const team = useTeamStore();
  const reads = useSyncExternalStore(readsSubscribe, readsSnapshot);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [editor, setEditor] = useState<TeamGroup | 'new' | null>(null);
  const myId = me.id.toLowerCase();
  const d = team.threads;
  const officeName = d?.office_name || t('Office');
  const teamGroupName = d?.office_name ? `${d.office_name} Team` : t('Team group');

  const listTime = (iso: string) => {
    if (!iso) return '';
    const dt = new Date(iso);
    if (isNaN(dt.getTime())) return '';
    const ago = daysAgo(dt);
    if (ago <= 0) return h24 ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}` : `${((dt.getHours() + 11) % 12) + 1}:${String(dt.getMinutes()).padStart(2, '0')} ${dt.getHours() >= 12 ? 'PM' : 'AM'}`;
    if (ago === 1) return t('Yesterday');
    if (ago < 7) return t(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dt.getDay()]);
    return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getFullYear()).slice(2)}`;
  };

  const convs: Conv[] = [];
  const teamConv = (key: string, name: string, channel: Channel, tags?: string[], empty?: string, sub?: string, avatar?: string | null): Conv => {
    const th = d?.threads.find((x) => x.thread_key === key);
    const mine = String(th?.last_sender_id ?? '').toLowerCase() === myId;
    const isGroup = channel === 'group';
    const who = !th ? '' : mine ? `${t('You')}: ` : !isGroup ? '' : th.last_sender_type === 'admin' ? `${officeName}: ` : th.last_sender_name ? `${th.last_sender_name.split(' ')[0]}: ` : '';
    return { id: `g:${key}`, name, channel, preview: th ? `${who}${th.last_preview ?? ''}` : (empty ?? t('Say hello')), at: th?.last_message_at ?? '', unread: teamUnread(key, myId), tags, sub, avatar: avatar ?? null };
  };
  if (d) {
    const inTeam = !d.team_group_members || d.team_group_members.map((x) => x.toLowerCase()).includes(myId);
    if (inTeam) convs.push(teamConv(TEAM_GROUP_KEY, teamGroupName, 'group', undefined, t('Everyone in the team'),
      `${d.team_group_members?.length ?? d.members.length + 1} ${t('team members')} + ${officeName}`));
    for (const g of d.groups) {
      const names = g.member_ids.map((id) => (id.toLowerCase() === myId ? t('You') : d.members.find((m) => m.id === id)?.name.split(' ')[0])).filter(Boolean) as string[];
      convs.push(teamConv(groupKey(g.id), g.name, 'group', undefined,
        `${g.member_ids.length} ${g.member_ids.length === 1 ? t('member') : t('members')}${g.include_office ? ` + ${officeName}` : ''}`,
        `${names.length > 4 ? `${names.slice(0, 4).join(', ')} +${names.length - 4}` : names.join(', ')}${g.include_office ? ` + ${officeName}` : ''}`));
    }
    convs.push(teamConv(officeKey(myId), officeName, 'person', undefined, undefined, t('Private chat')));
    for (const m of d.members) {
      const role = m.role === 'driver' ? t('Driver') : t('Team');
      convs.push(teamConv(dmKey(myId, m.id), m.name, 'person', [role], undefined, `${role} · ${t('private chat')}`, m.avatar));
    }
  }
  for (const j of jobs) {
    const msgs = store.messagesOf(j.booking.id);
    const last = msgs[msgs.length - 1];
    const mine = !!last && isMine(last);
    const real = lastReal(msgs);
    const who = !last ? '' : mine ? `${t('You')}: ` : last.sender_type === 'admin' ? `${last.sender_name || officeName}: ` : last.sender_type === 'customer' ? '' : `${String(last.sender_name || '').split(' ')[0]}: `;
    const b = j.booking;
    const dt = new Date(`${b.booking_date}T00:00:00`);
    const [h, mi] = String(b.start_time ?? '').split(':').map(Number);
    const day = dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const when = isNaN(h) ? day : `${day}, ${h24 ? `${String(h).padStart(2, '0')}:${String(mi || 0).padStart(2, '0')}` : `${((h + 11) % 12) + 1}:${String(mi || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`}`;
    convs.push({
      id: `b:${b.id}`, name: b.customer_name || t('Customer'), channel: 'booking',
      preview: last ? `${who}${quoteSnippet(last)}` : (b.service_name ? `${b.service_name} · ${t('no messages yet')}` : t('No messages yet.')),
      at: last?.created_at ?? '',
      unread: !!real && !isMine(real) && real.created_at > (reads[b.id] ?? ''),
      tags: [when],
      avatar: b.customer_avatar_url ?? null,
      member: !!b.is_member,
    });
  }

  // Team group always first; then my pins (latest pin on top); then by time.
  const pins = useMemo(() => d?.pins ?? [], [d?.pins]);
  const pinRank = useMemo(() => {
    const m = new Map<string, number>();
    pins.forEach((id, i) => m.set(id, i));
    m.set(`g:${TEAM_GROUP_KEY}`, 1e9);
    return m;
  }, [pins]);
  const unreadCount = convs.filter((c) => c.unread).length;
  const needle = q.trim().toLowerCase();
  const shown = convs
    .filter((c) => {
      if (filter === 'unread' && !c.unread) return false;
      if (filter === 'team' && c.channel === 'booking') return false;
      if (filter === 'booking' && c.channel !== 'booking') return false;
      if (!needle) return true;
      return [c.name, c.preview, ...(c.tags ?? [])].join(' ').toLowerCase().includes(needle);
    })
    .sort((a, b) => {
      const pa = pinRank.get(a.id), pb = pinRank.get(b.id);
      if (pa != null || pb != null) return (pb ?? -1) - (pa ?? -1);
      return ((Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)) || a.id.localeCompare(b.id);
    });
  const hasTeam = convs.some((c) => c.channel !== 'booking');
  const pills: [Filter, string][] = [['all', t('All')], ['unread', t('Unread')], ...(hasTeam ? [['team', t('Team')] as [Filter, string]] : []), ['booking', t('Bookings')]];

  const myGroup = (id: string) => {
    if (!id.startsWith('g:grp:')) return null;
    const g = d?.groups.find((x) => groupKey(x.id) === id.slice(2));
    return g && String(g.created_by_member ?? '').toLowerCase() === myId ? g : null;
  };
  // Long press: pin / unpin, and delete for a group I made (web chat menu).
  const menu = (c: Conv) => {
    if (c.id === `g:${TEAM_GROUP_KEY}` || !d) return;
    const pinned = pins.includes(c.id);
    const g = myGroup(c.id);
    const togglePin = () => savePins(token, pinned ? pins.filter((x) => x !== c.id) : [...pins, c.id]);
    const removeGroup = () => Alert.alert(t('Delete group'), t('Delete "{name}"? The group and all its messages are removed for everyone.', { name: g!.name }), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete group'), style: 'destructive', onPress: () => { deleteGroup(token, g!.id).then(() => refreshThreads(token)).catch((e) => Alert.alert(t('Could not delete'), (e as Error).message)); } },
    ]);
    const opts = [pinned ? t('Unpin chat') : t('Pin chat'), ...(g ? [t('Edit group'), t('Delete group')] : []), t('Cancel')];
    const pick = (i: number) => { if (i === 0) togglePin(); else if (g && i === 1) setEditor(g); else if (g && i === 2) removeGroup(); };
    if (Platform.OS === 'ios') ActionSheetIOS.showActionSheetWithOptions({ options: opts, cancelButtonIndex: opts.length - 1, destructiveButtonIndex: g ? 2 : undefined, title: c.name }, pick);
    else {
      const buttons: AlertButton[] = opts.slice(0, -1).map((label, i) => ({ text: label, style: g && i === 2 ? 'destructive' : 'default', onPress: () => pick(i) }));
      Alert.alert(c.name, undefined, [...buttons, { text: t('Cancel'), style: 'cancel' }], { cancelable: true });
    }
  };

  const open = (c: Conv) => {
    if (c.channel === 'booking') { const j = jobs.find((x) => `b:${x.booking.id}` === c.id); if (j) onOpenBooking(j); }
    else onOpenTeam(c);
  };

  return (
    <View style={s.root}>
      <View style={s.head}>
        <Text style={s.title}>{t('Chats')}</Text>
        {d && (
          <Pressable onPress={() => setEditor('new')} hitSlop={6} style={({ pressed }) => [s.headBtn, pressed && { backgroundColor: 'rgba(0,0,0,0.05)' }]} accessibilityLabel={t('New group')}>
            <Users size={18} color={cw.sub} strokeWidth={2} />
            <Plus size={10} color={cw.sub} strokeWidth={3.5} style={{ marginLeft: -3, marginTop: -12 }} />
          </Pressable>
        )}
      </View>
      <View style={s.searchWrap}>
        <View style={s.search}>
          <Search size={16} color={cw.sub} strokeWidth={2} />
          <TextInput value={q} onChangeText={setQ} placeholder={t('Search name, phone or message')} placeholderTextColor={cw.sub} style={s.searchInput} />
          {!!q && <Pressable onPress={() => setQ('')} hitSlop={8}><X size={16} color={cw.sub} /></Pressable>}
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.pillsBar} contentContainerStyle={s.pills}>
        {pills.map(([f, label]) => {
          const on = filter === f;
          return (
            <Pressable key={f} onPress={() => setFilter(f)} style={[s.pill, on && s.pillOn]}>
              <Text style={[s.pillText, on && s.pillTextOn]}>{label}{f === 'unread' && unreadCount > 0 ? ` ${unreadCount}` : ''}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView style={s.flex} keyboardShouldPersistTaps="handled">
        {shown.length === 0 ? (
          <Text style={s.empty}>
            {!d && !team.error ? t('Loading chats…') : q ? `${t('No chats match')} "${q}".` : filter === 'unread' ? t('You’re all caught up.') : t('No chats here yet.')}
          </Text>
        ) : shown.map((c) => (
          <Pressable key={c.id} onPress={() => open(c)} onLongPress={() => menu(c)} delayLongPress={450}
            style={({ pressed }) => [s.row, pressed && { backgroundColor: '#f5f8fc' }]}>
            <ChatAvatar id={c.id} name={c.name} channel={c.channel} size={44} uri={c.avatar} />
            <View style={s.mid}>
              <View style={s.line}>
                {c.member && <Crown size={14} color="#fbbf24" strokeWidth={2.2} />}
                <Text style={[s.name, c.unread && s.nameOn]} numberOfLines={1}>{c.name}</Text>
                <Text style={[s.when, c.unread && s.whenOn]}>{listTime(c.at)}</Text>
              </View>
              <View style={s.line}>
                <Text style={s.preview} numberOfLines={1}>{c.preview}</Text>
                {pinRank.has(c.id) && <Pin size={14} color={cw.muted} strokeWidth={2.2} style={{ transform: [{ rotate: '45deg' }] }} />}
                {c.unread && <View style={s.dot} />}
              </View>
              {!!c.tags?.length && (
                <View style={s.tags}>{c.tags.map((x) => <Text key={x} style={s.tag}>{x}</Text>)}</View>
              )}
            </View>
          </Pressable>
        ))}
      </ScrollView>
      {editor && d && (
        <GroupEditor
          open
          members={d.members}
          group={editor === 'new' ? null : editor}
          officeName={officeName}
          onClose={() => setEditor(null)}
          onSave={async (name, ids, includeOffice) => {
            const r = await saveGroup(token, { id: editor === 'new' ? null : editor.id, name, member_ids: ids, include_office: includeOffice });
            await refreshThreads(token);
            if (editor === 'new' && r.group?.id) {
              onOpenTeam({ id: `g:${groupKey(r.group.id)}`, name, channel: 'group', preview: '', at: '', unread: false, sub: '' });
            }
          }}
          onDelete={editor === 'new' ? undefined : async () => { await deleteGroup(token, editor.id); await refreshThreads(token); }}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  flex: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  title: { flex: 1, fontSize: 20, fontWeight: '700', color: cw.text, letterSpacing: -0.2 },
  headBtn: { width: 36, height: 36, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  searchWrap: { paddingHorizontal: 12, paddingBottom: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 36, borderRadius: 8, paddingHorizontal: 12, backgroundColor: cw.field },
  searchInput: { flex: 1, fontSize: 15, color: cw.text, paddingVertical: 0 },
  pillsBar: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: cw.line },
  pills: { gap: 6, paddingHorizontal: 12, paddingBottom: 10 },
  pill: { height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: cw.chip, borderWidth: 1, borderColor: 'transparent' },
  pillOn: { backgroundColor: cw.accentSoft, borderColor: cw.accent },
  pillText: { fontSize: 12.5, fontWeight: '500', color: cw.chipText },
  pillTextOn: { color: cw.accent },
  empty: { textAlign: 'center', fontSize: 13, color: cw.sub, paddingHorizontal: 24, paddingVertical: 56 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  mid: { flex: 1, minWidth: 0, paddingVertical: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 16.5, fontWeight: '500', color: cw.text },
  nameOn: { fontWeight: '600' },
  when: { fontSize: 13, color: cw.muted },
  whenOn: { color: cw.accent, fontWeight: '600' },
  preview: { flex: 1, fontSize: 14.5, color: cw.sub, marginTop: 2 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: cw.accent },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  tag: { fontSize: 10.5, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: cw.tag, color: cw.tagText, overflow: 'hidden' },
});
