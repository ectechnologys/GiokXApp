// Settings → Notifications, as the web's NotificationsSettings: email delivery
// (Resend or SMTP) with a test send, email colours, the per-event switches /
// notes / preview, the automated chat messages and the "team arrived" quick
// replies. Same app_settings keys as the web.
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react-native';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View, type TextInputProps } from 'react-native';
import { WebView } from 'react-native-webview';
import { tell } from '../../dialogs';
import { Input, Label, Select } from '../../form';
import { blue, gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { previewTemplate, sendTestEmail } from '../../web/notify';
import { Button, c, ColorInput, SectionColumn, SettingCard, Toggle } from './common';

const NOTIF_EVENTS: Array<{ key: string; label: string; desc: string; customer: boolean; admin: boolean }> = [
  { key: 'new_booking',        label: 'New booking',        desc: 'The moment a booking is created',          customer: true,  admin: true },
  { key: 'booking_confirmed',  label: 'Booking confirmed',  desc: 'When status changes to Confirmed',         customer: true,  admin: true },
  { key: 'booking_cancelled',  label: 'Booking cancelled',  desc: 'Cancelled by the customer or admin',        customer: true,  admin: true },
  { key: 'booking_rescheduled',label: 'Booking rescheduled',desc: 'When the date or time is changed',          customer: true,  admin: true },
  { key: 'booking_reminder',   label: 'Booking reminder',   desc: 'Sent ahead of each visit',                  customer: true,  admin: true },
  { key: 'payment_received',   label: 'Payment received',   desc: 'When a booking is marked paid — a receipt', customer: true,  admin: true },
  { key: 'job_complete',       label: 'Job complete · review', desc: 'When the visit is marked complete',      customer: true,  admin: true },
];

/** lib/noSpace stripSpaces: email / login fields never hold whitespace. */
const stripSpaces = (v: string) => v.replace(/[\s​-‍﻿]+/g, '');

/** The web's uncontrolled `<Input defaultValue onChange>`; `scrub` mimics noSpaceProps. */
function DebInput({ initial, onValue, scrub, ...props }: Omit<TextInputProps, 'value'> & { label?: ReactNode; initial: string; onValue: (v: string) => void; scrub?: boolean }) {
  const [v, setV] = useState(initial);
  return <Input {...props} value={v} autoCapitalize={scrub ? 'none' : props.autoCapitalize} autoCorrect={scrub ? false : props.autoCorrect}
    onChangeText={t => { const n = scrub ? stripSpaces(t) : t; setV(n); onValue(n); }} />;
}

export function NotificationsSettings({ tenantId }: { tenantId: string }) {
  const { data: s } = useSettings(tenantId);
  const update = useUpdateSettings();
  const { width } = useWindowDimensions();
  const debs = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const save = (updates: any) => update.mutateAsync({ tenantId, updates }).catch((e: any) => { void tell(e?.message ?? 'Failed to save'); });
  const saveDeb = (updates: any, ms = 700) => {
    const k = Object.keys(updates)[0]; clearTimeout(debs.current[k]);
    debs.current[k] = setTimeout(() => save(updates), ms);
  };
  const enabled = (s as any)?.email_enabled === true;
  const provider = ((s as any)?.email_provider ?? 'resend') as 'resend' | 'smtp';
  const evts: Record<string, { customer?: boolean; admin?: boolean }> = ((s as any)?.notif_events && typeof (s as any).notif_events === 'object') ? (s as any).notif_events : {};
  const setEvt = (key: string, aud: 'customer' | 'admin', on: boolean) => {
    const next = { ...evts, [key]: { ...(evts[key] ?? {}), [aud]: on } };
    save({ notif_events: next });
  };
  const notes: Record<string, string> = ((s as any)?.notif_notes && typeof (s as any).notif_notes === 'object') ? (s as any).notif_notes : {};
  const saveNote = (key: string, val: string) => {
    const next: Record<string, string> = { ...notes };
    if (val.trim()) next[key] = val; else delete next[key];
    save({ notif_notes: next });
  };
  const [editing, setEditing] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const runTest = async () => {
    setTesting(true); setTestMsg(null);
    const r = await sendTestEmail(tenantId);
    setTesting(false);
    if (r.ok) setTestMsg({ ok: true, text: `Sent to ${r.recipient}. Check that inbox (and spam).` });
    else setTestMsg({ ok: false, text: r.reason || r.error || 'Failed to send.' });
  };
  // Fold phone opened / landscape: the web's 4-column table. Upright phone:
  // each event's switches sit on a line under its name.
  const wide = width >= 600;
  const sx = s as any;

  return (
    <SectionColumn max={672}>
      <SettingCard title="Email delivery" subtitle="Send booking emails via Resend, or your own SMTP server (no per-email cost)."
        action={<Toggle on={enabled} onChange={v => save({ email_enabled: v })} />}>
        <View style={{ marginBottom: 16 }}>
          <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Send email notifications</Text>
          <Text style={c.hint}>Master switch — nothing sends while this is off.</Text>
        </View>
        <View style={{ marginBottom: 16, maxWidth: 288 }}>
          <Select label="How to send" title="HOW TO SEND" value={provider}
            options={[{ value: 'resend', label: 'Resend (API — free tier, easiest)' }, { value: 'smtp', label: 'My own SMTP server (no per-email cost)' }]}
            onChange={v => save({ email_provider: v })} />
        </View>
        {s && (
          <View style={n.grid}>
            {provider === 'resend' ? (
              <View style={n.full}>
                <DebInput label="Resend API key" secureTextEntry placeholder="re_xxxxxxxx" autoCapitalize="none" autoCorrect={false}
                  initial={sx?.email_api_key ?? ''} onValue={v => saveDeb({ email_api_key: v.trim() })} />
                <Text style={[c.small, { marginTop: 4 }]}>Create one at resend.com → API Keys. Stored securely; only the server reads it.</Text>
              </View>
            ) : (
              <>
                <View style={n.half}><DebInput label="SMTP host" placeholder="smtp.yourhost.com" autoCapitalize="none" autoCorrect={false}
                  initial={sx?.email_smtp_host ?? ''} onValue={v => saveDeb({ email_smtp_host: v.trim() })} /></View>
                <View style={n.half}><DebInput label="Port" keyboardType="number-pad" placeholder="465"
                  initial={String(sx?.email_smtp_port ?? 465)} onValue={v => saveDeb({ email_smtp_port: +v })} /></View>
                <View style={n.half}><DebInput label="SMTP username" placeholder="donotreply@yourdomain.com" scrub
                  initial={sx?.email_smtp_user ?? ''} onValue={v => saveDeb({ email_smtp_user: v })} /></View>
                <View style={n.half}><DebInput label="SMTP password" secureTextEntry placeholder="••••••••" autoCapitalize="none"
                  initial={sx?.email_smtp_pass ?? ''} onValue={v => saveDeb({ email_smtp_pass: v })} /></View>
                <Text style={[c.small, n.full]}>
                  Use port <Text style={{ fontWeight: '700' }}>465</Text> (SSL — recommended) or <Text style={{ fontWeight: '700' }}>587</Text> (STARTTLS). Gmail/Workspace needs an App Password. Stored securely; only the server reads it.
                </Text>
              </>
            )}
            <View style={n.half}><DebInput label="From address" placeholder="hello@yourdomain.com" scrub keyboardType="email-address"
              initial={sx?.email_from ?? ''} onValue={v => saveDeb({ email_from: v })} /></View>
            <View style={n.half}><DebInput label="From name" placeholder="Business name"
              initial={sx?.email_from_name ?? ''} onValue={v => saveDeb({ email_from_name: v })} /></View>
            <View style={n.full}><DebInput label="Admin recipient (for admin alerts)" placeholder="you@yourdomain.com" scrub keyboardType="email-address"
              initial={sx?.email_admin_to ?? ''} onValue={v => saveDeb({ email_admin_to: v })} /></View>
          </View>
        )}
        <Text style={{ fontSize: 11, color: '#d97706', marginTop: 0 }}>Verify your sending domain (SPF/DKIM) so emails land in the inbox, not spam.</Text>
        <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100], flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Button size="sm" variant="secondary" onPress={runTest} loading={testing}>Send test email</Button>
          <Text style={[c.hint, { flex: 1, minWidth: 160 }]}>Sends to your admin recipient using the settings above.</Text>
        </View>
        {testMsg && (
          <View style={{ marginTop: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: testMsg.ok ? '#ecfdf5' : '#fef2f2' }}>
            <Text style={{ fontSize: 12, color: testMsg.ok ? '#047857' : '#b91c1c' }}>{testMsg.ok ? '✓ ' : '✕ '}{testMsg.text}</Text>
          </View>
        )}
      </SettingCard>

      <SettingCard title="Email appearance" subtitle="Pick the header and footer colours for your notification emails. Text adjusts automatically for contrast.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
          {([['Header background', 'email_header_bg'], ['Body background', 'email_body_bg'], ['Footer background', 'email_footer_bg']] as const).map(([label, key]) => {
            const val = (sx?.[key] as string) || '';
            return (
              <View key={key} style={{ flexGrow: 1, flexBasis: 150 }}>
                <Label>{label}</Label>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ColorInput value={val || '#ffffff'} onChange={v => saveDeb({ [key]: v })} size={36} radius={4} />
                  <Text style={{ fontSize: 12, color: gray[500], fontFamily: 'monospace' }}>{val || 'Default (white)'}</Text>
                  {!!val && <Pressable onPress={() => save({ [key]: '' })} hitSlop={6}><Text style={{ fontSize: 12, color: gray[500], textDecorationLine: 'underline' }}>Reset</Text></Pressable>}
                </View>
              </View>
            );
          })}
        </View>
        <Text style={[c.small, { marginTop: 12 }]}>Leave white for the clean default. Dark colours automatically switch the text to white. Use “Preview” on any template below to see it.</Text>
      </SettingCard>

      <SettingCard title="Events" subtitle="Choose which emails go out, and to whom. Add a note or preview each below.">
        <View>
          {wide && (
            <View style={n.tr}>
              <Text style={[n.th, { flex: 1, textAlign: 'left' }]}>Event</Text>
              <Text style={[n.th, { width: 80 }]}>Customer</Text>
              <Text style={[n.th, { width: 80 }]}>Admin</Text>
              <Text style={[n.th, { width: 96 }]}>Note</Text>
            </View>
          )}
          {NOTIF_EVENTS.map(e => {
            const label = (
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{e.label}</Text>
                <Text style={c.hint}>{e.desc}</Text>
                {/* The reminder's timing belongs with the reminder itself. */}
                {e.key === 'booking_reminder' && s && (
                  <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ fontSize: 12, color: gray[600] }}>Send</Text>
                    <TextInput keyboardType="number-pad" defaultValue={String(sx?.notif_reminder_hours ?? 24)} maxLength={2}
                      onChangeText={t => saveDeb({ notif_reminder_hours: Math.min(72, Math.max(1, +t || 24)) })}
                      style={n.smallInput} />
                    <Text style={{ fontSize: 12, color: gray[600] }}>hours before the visit</Text>
                  </View>
                )}
              </View>
            );
            const cust = e.customer ? <Toggle on={evts[e.key]?.customer === true} size="sm" onChange={v => setEvt(e.key, 'customer', v)} /> : <Text style={{ color: gray[300], fontSize: 12 }}>—</Text>;
            const adm = e.admin ? <Toggle on={evts[e.key]?.admin === true} size="sm" onChange={v => setEvt(e.key, 'admin', v)} /> : <Text style={{ color: gray[300], fontSize: 12 }}>—</Text>;
            const edit = (
              <Pressable onPress={() => setEditing(editing === e.key ? null : e.key)} hitSlop={8}>
                <Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>{editing === e.key ? 'Close' : 'Edit'}</Text>
              </Pressable>
            );
            return (
              <Fragment key={e.key}>
                {wide ? (
                  <View style={[n.tr, n.td]}>
                    {label}
                    <View style={[n.cell, { width: 80 }]}>{cust}</View>
                    <View style={[n.cell, { width: 80 }]}>{adm}</View>
                    <View style={[n.cell, { width: 96 }]}>{edit}</View>
                  </View>
                ) : (
                  <View style={n.td}>
                    {label}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 10 }}>
                      <View style={n.inline}><Text style={n.thInline}>CUSTOMER</Text>{cust}</View>
                      <View style={n.inline}><Text style={n.thInline}>ADMIN</Text>{adm}</View>
                      <View style={{ marginLeft: 'auto' }}>{edit}</View>
                    </View>
                  </View>
                )}
                {editing === e.key && (
                  <View style={n.editBox}>
                    <View>
                      <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700], marginBottom: 4 }}>Note shown in this email (optional)</Text>
                      <NoteBox initial={notes[e.key] ?? ''} onDone={v => saveNote(e.key, v)} />
                      <Text style={[c.small, { marginTop: 4 }]}>Shows as a highlighted “Booking notes” box in the <Text style={{ fontWeight: '700' }}>{e.label}</Text> email. Leave blank to hide. Saves when you click away.</Text>
                    </View>
                    <NotifPreview tenantId={tenantId} eventKey={e.key} />
                  </View>
                )}
              </Fragment>
            );
          })}
        </View>
      </SettingCard>

      <ChatNoticesCard tenantId={tenantId} s={s} save={save} />
      <ArrivalRepliesCard s={s} save={save} />
    </SectionColumn>
  );
}

/** A textarea with a defaultValue that saves on blur (web onBlur). */
function NoteBox({ initial, onDone, placeholder = 'e.g. Please ensure someone is home. Our team will call ~30 min before arrival.', style }: { initial: string; onDone: (v: string) => void; placeholder?: string; style?: any }) {
  const val = useRef(initial);
  return (
    <TextInput multiline textAlignVertical="top" defaultValue={initial} placeholder={placeholder} placeholderTextColor={gray[400]}
      onChangeText={t => { val.current = t; }} onBlur={() => onDone(val.current)}
      style={[c.input, { minHeight: 58 }, style]} />
  );
}

// Automated in-chat messages (separate from email). Saved to chat_notices JSON.
const CHAT_NOTICE_ROWS: Array<{ key: string; label: string; hint: string; def: string }> = [
  { key: 'driver_on_way', label: 'Driver on the way', hint: '1 hour before the booking, for bookings with a driver — once per booking. Needs the chat to be open by then (with “30 minutes before” it waits until the chat opens).', def: 'Your driver is on the way. 🚗' },
  { key: 'arrived',       label: 'Team arrived',      hint: 'When the team taps “Arrived”.', def: 'Your team has arrived and will begin shortly. 👋' },
  { key: 'started',       label: 'Job started',       hint: 'When the team taps “Start job”.', def: 'Your service has started — we’ll let you know once it’s complete. 🧹' },
  { key: 'completed',     label: 'Job completed',     hint: 'When the team taps “Job complete”, once per booking — even if the chat closes then. Plays the Completed chime on the customer’s phone.', def: 'Your service is complete — thank you for choosing us! ✨' },
  { key: 'late',          label: 'Running late',      hint: 'When the booking time passes without an Arrived tap.', def: 'Apologies — your team is running a little behind and will be there as soon as possible. Thank you for your patience. 🙏' },
  { key: 'review', label: 'Review request', hint: 'When the team taps “Job complete”, once per booking — only while the chat is still open (set “When the chat closes” to 3 hours after the booking ends, or end of the day).', def: 'Your service is complete — thank you for choosing us! If you have a moment, we would really appreciate a quick review. You can leave one from My Appointments in your account. ⭐' },
  { key: 'payment_reminder', label: 'Payment reminder', hint: '2 hours after the booking ends, if it still has an amount due — only while the chat is still open (set “When the chat closes” to 3 hours after the booking ends, or end of the day).', def: 'A friendly reminder: there is still an outstanding balance for this booking. You can settle it from My Appointments in your account. Thank you! 💳' },
];
function ChatNoticesCard({ tenantId: _tenantId, s, save }: { tenantId: string; s: any; save: (u: any) => void }) {
  const notices: Record<string, { enabled?: boolean; text?: string }> = (s?.chat_notices && typeof s.chat_notices === 'object') ? s.chat_notices : {};
  const saveNotice = (key: string, patch: { enabled?: boolean; text?: string }) =>
    save({ chat_notices: { ...notices, [key]: { ...(notices[key] ?? {}), ...patch } } });
  return (
    <SettingCard plan="chat" title="Automated chat messages" subtitle="Posted into the customer’s booking chat automatically when the crew engages — separate from email. Requires Customer Chat to be enabled.">
      <View style={{ gap: 16 }}>
        {CHAT_NOTICE_ROWS.map((r, i) => {
          const cfg = notices[r.key] ?? {};
          const on = cfg.enabled !== false;
          return (
            <View key={r.key} style={i > 0 ? { borderTopWidth: 1, borderTopColor: gray[100], paddingTop: 16 } : undefined}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{r.label}</Text>
                  <Text style={c.hint}>{r.hint}</Text>
                </View>
                <Toggle on={on} onChange={v => saveNotice(r.key, { enabled: v })} />
              </View>
              {on && <NoteBox initial={cfg.text ?? r.def} placeholder={r.def} onDone={v => saveNotice(r.key, { text: v })} style={{ marginTop: 8 }} />}
            </View>
          );
        })}
      </View>
      <Text style={[c.small, { marginTop: 12 }]}>Leave a box blank to use the default wording. Messages appear from your Admin label.</Text>
    </SettingCard>
  );
}

// Quick replies the customer app offers when the team taps "Arrived". Saved to
// app_settings `arrival_quick_replies` = { enabled, replies }.
const ARRIVAL_REPLY_DEFAULTS = ['OK, coming down now', 'Please come up directly', 'I will be there in 10 minutes'];
const ARRIVAL_REPLY_MAX = 6;
const ARRIVAL_REPLY_LEN = 80;
function ArrivalRepliesCard({ s, save }: { s: any; save: (u: any) => void }) {
  const raw = (s?.arrival_quick_replies && typeof s.arrival_quick_replies === 'object') ? s.arrival_quick_replies : {};
  const on = raw.enabled !== false;
  const saved: string[] = Array.isArray(raw.replies) ? raw.replies.filter((r: unknown) => typeof r === 'string') : ARRIVAL_REPLY_DEFAULTS;
  const [list, setList] = useState<string[]>(saved);
  const savedKey = JSON.stringify(saved);
  useEffect(() => { setList(JSON.parse(savedKey)); }, [savedKey]);
  const store = (next: string[], enabled = on) => save({ arrival_quick_replies: { enabled, replies: next.map(r => r.trim()).filter(Boolean) } });
  const edit = (i: number, v: string) => setList(l => l.map((x, j) => (j === i ? v.slice(0, ARRIVAL_REPLY_LEN) : x)));
  const remove = (i: number) => { const next = list.filter((_, j) => j !== i); setList(next); store(next); };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= list.length) return;
    const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; setList(next); store(next);
  };
  // onBlur must see the latest list (state updates are async).
  const listRef = useRef(list); listRef.current = list;
  return (
    <SettingCard plan="chat" title="Team arrived quick replies"
      subtitle="When the team taps “Arrived”, the customer app pops up these replies. One tap sends it straight into the booking chat. Requires Customer Chat to be enabled."
      action={<Toggle on={on} onChange={v => store(list, v)} />}>
      {on ? (
        <View style={{ gap: 8 }}>
          {list.map((r, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View>
                <Pressable onPress={() => move(i, -1)} disabled={i === 0} hitSlop={4} style={{ opacity: i === 0 ? 0.3 : 1 }} accessibilityLabel="Move up"><ChevronUp size={16} color={gray[400]} /></Pressable>
                <Pressable onPress={() => move(i, 1)} disabled={i === list.length - 1} hitSlop={4} style={{ opacity: i === list.length - 1 ? 0.3 : 1 }} accessibilityLabel="Move down"><ChevronDown size={16} color={gray[400]} /></Pressable>
              </View>
              <TextInput value={r} maxLength={ARRIVAL_REPLY_LEN} placeholder="e.g. OK, coming down now" placeholderTextColor={gray[400]}
                onChangeText={t => edit(i, t)} onBlur={() => store(listRef.current)}
                style={[c.input, { flex: 1 }]} />
              <Pressable onPress={() => remove(i)} hitSlop={6} style={{ padding: 8 }} accessibilityLabel="Remove reply"><Trash2 size={15} color={gray[400]} /></Pressable>
            </View>
          ))}
          {list.length < ARRIVAL_REPLY_MAX && (
            <Pressable onPress={() => setList(l => [...l, ''])} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, alignSelf: 'flex-start' }}>
              <Plus size={13} color={blue} /><Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>Add a reply</Text>
            </Pressable>
          )}
          <Text style={[c.small, { paddingTop: 4 }]}>Up to {ARRIVAL_REPLY_MAX} replies, {ARRIVAL_REPLY_LEN} characters each. Shown in this order; saves when you click away. Empty boxes are left out.</Text>
        </View>
      ) : (
        <Text style={c.hint}>Off — the app shows no pop-up when the team arrives.</Text>
      )}
    </SettingCard>
  );
}

function NotifPreview({ tenantId, eventKey }: { tenantId: string; eventKey: string }) {
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const doPreview = async () => {
    setPreviewing(true);
    const r = await previewTemplate(tenantId, eventKey as any);
    setPreviewing(false);
    setPreview(r ?? { subject: '(preview failed)', html: '<p style="font-family:sans-serif;color:#dc2626">Could not render preview.</p>' });
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ fontSize: 11, color: gray[500], flex: 1, minWidth: 150 }}>See how this email looks with your logo, colours and note.</Text>
        <Button size="sm" variant="secondary" onPress={doPreview} loading={previewing}>Preview email</Button>
      </View>
      {preview && (
        <View style={{ marginTop: 4, borderWidth: 1, borderColor: gray[200], borderRadius: 8, overflow: 'hidden', backgroundColor: '#fff' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: gray[100], backgroundColor: gray[50] }}>
            <Text style={{ fontSize: 12, color: gray[500], flex: 1 }} numberOfLines={1}>Subject: <Text style={{ fontWeight: '700', color: gray[800] }}>{preview.subject}</Text></Text>
            <Pressable onPress={() => setPreview(null)} hitSlop={6}><Text style={{ fontSize: 12, color: gray[400] }}>Close</Text></Pressable>
          </View>
          {/* The web's sandboxed iframe: no scripts, links stay inside. */}
          <WebView originWhitelist={['*']} source={{ html: `<meta name="viewport" content="width=device-width, initial-scale=1">${preview.html}` }}
            javaScriptEnabled={false} style={{ height: 340, backgroundColor: '#fff' }} nestedScrollEnabled
            onShouldStartLoadWithRequest={req => req.url === 'about:blank' || req.url.startsWith('data:')} />
          <Text style={{ paddingHorizontal: 12, paddingVertical: 6, fontSize: 10.5, color: gray[400], borderTopWidth: 1, borderTopColor: gray[100] }}>Preview uses sample data — real emails fill in the actual booking.</Text>
        </View>
      )}
    </View>
  );
}

const n = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 12, marginBottom: 12 },
  full: { width: '100%' },
  half: { flexGrow: 1, flexBasis: 200 },
  tr: { flexDirection: 'row', alignItems: 'center' },
  th: { fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: gray[400], textAlign: 'center', paddingVertical: 8, textTransform: 'uppercase' },
  thInline: { fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: gray[400] },
  td: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: gray[100] },
  cell: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  smallInput: { width: 56, borderWidth: 1, borderColor: gray[200], borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: 12, color: gray[800], backgroundColor: '#fff' },
  editBox: { borderTopWidth: 1, borderTopColor: gray[100], backgroundColor: gray[50], paddingHorizontal: 12, paddingVertical: 12, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, gap: 16 },
});
