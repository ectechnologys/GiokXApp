// Settings → WABA tabs, as the web's QuickRepliesCard, WaTemplatesCard and
// WaPaymentReminderCard (payment + booking reminders).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ask } from '../../dialogs';
import { Input, Label, Select } from '../../form';
import { supabase } from '../../supabase';
import { blue, gray } from '../../ui';
import { useSettings, useTenant, useUpdateSettings } from '../../web/data';
import { MAX_QUICK_REPLY_PHOTOS, normalizeShortcut, parseQuickReplies, storedQuickReply, type QuickReply } from '../../web/quickReplies';
import { useTenantLiveDomainNames } from '../../web/settingsData';
import { compressImage } from '../../web/settingsImageCompress';
import { pickImagesAsk } from '../../web/settingsPickImage';
import {
  accountLinkPreview, compileTemplate, createTemplate, deleteTemplate, listTemplates, previewReminder, REMINDER_VARS,
  templateBody, templateSlots, whatsappStatus, type WaTemplate,
} from '../../web/whatsappConnect';
import { Button, SettingCard, Textarea, Toggle, uuid } from './common';

const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

// ─── QUICK REPLIES ───────────────────────────────────────────────────────────

export function QuickRepliesCard({ tenantId }: { tenantId: string }) {
  const { data: settings } = useSettings(tenantId);
  const update = useUpdateSettings();
  const saved = useMemo(() => parseQuickReplies((settings as any)?.quick_replies), [settings]);
  const [draft, setDraft] = useState<QuickReply[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const items = draft ?? saved;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);

  const setItem = (id: string, patch: Partial<QuickReply>) =>
    setDraft(items.map(r => (r.id === id ? { ...r, ...patch } : r)));
  const add = () =>
    setDraft([...items, { id: uuid(), shortcut: '', text: '', images: [] }]);
  const remove = (id: string) => setDraft(items.filter(r => r.id !== id));

  // Same bucket and compression as a chat photo, under {tenantId}/quick-replies/.
  const [upBusy, setUpBusy] = useState<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const attach = async (id: string) => {
    setErr(null);
    const have0 = itemsRef.current.find(r => r.id === id)?.images ?? [];
    // The web's <input accept="image/*,.heic,.heif" multiple>: Photos or Files.
    let files;
    try {
      files = await pickImagesAsk({ multiple: true, limit: Math.max(1, MAX_QUICK_REPLY_PHOTOS - have0.length), types: ['image/*', 'image/heic', 'image/heif'], title: 'Add photos' });
    } catch (e: any) { setErr(e?.message ?? 'Photo access was not given.'); return; }
    if (!files?.length) return;
    setUpBusy(id);
    try {
      for (const [i, file] of files.entries()) {
        const have = itemsRef.current.find(r => r.id === id)?.images ?? [];
        if (have.length >= MAX_QUICK_REPLY_PHOTOS) {
          setErr(`A reply can have up to ${MAX_QUICK_REPLY_PHOTOS} photos.`); break;
        }
        // The web's compressImageForChat: 1280 px, ~150 KB, shrinking further if needed.
        const compressed = (await compressImage({ uri: file.uri, width: file.width, height: file.height, mimeType: file.mimeType, name: file.name })).body;
        const path = `${tenantId}/quick-replies/${id}-${Date.now()}-${i}.jpg`;
        const { error: upErr } = await supabase.storage.from('booking-photos')
          .upload(path, compressed, { contentType: 'image/jpeg', upsert: true });
        if (upErr) throw upErr;
        const { data: { publicUrl } } = supabase.storage.from('booking-photos').getPublicUrl(path);
        const next = itemsRef.current.map(r => (r.id === id ? { ...r, images: [...r.images, publicUrl] } : r));
        itemsRef.current = next;
        setDraft(next);
      }
    } catch (e: any) {
      setErr(e?.message ? `Photo upload failed: ${e.message}` : 'Photo upload failed.');
    } finally { setUpBusy(null); }
  };

  const save = async () => {
    setErr(null);
    const cleaned = items
      .map(r => ({ ...r, shortcut: normalizeShortcut(r.shortcut), text: r.text.trim() }))
      .filter(r => r.text || r.images.length);
    const blank = cleaned.find(r => !r.shortcut);
    if (blank) { setErr('Every reply needs a shortcut — that is what you type after the slash.'); return; }
    const dupe = cleaned.find((r, i) => cleaned.findIndex(o => o.shortcut === r.shortcut) !== i);
    if (dupe) { setErr(`Two replies both use /${dupe.shortcut}. Shortcuts have to be different.`); return; }
    setBusy(true);
    try {
      await update.mutateAsync({ tenantId, updates: { quick_replies: cleaned.map(storedQuickReply) } as any });
      setDraft(null);
    } catch (e: any) { setErr(e?.message ?? 'Could not save.'); }
    finally { setBusy(false); }
  };

  return (
    <SettingCard
      plan="chat" title="Quick replies"
      subtitle={'Answers you send often, with an optional photo. Type "/" in any chat to pick one — it fills the box so you can edit before sending.'}
    >
      <View style={{ gap: 12 }}>
        {!items.length && <Text style={q.hint}>No quick replies yet.</Text>}
        {items.map(r => (
          <View key={r.id} style={q.item}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: blue }}>/</Text>
              <TextInput
                value={r.shortcut}
                onChangeText={t => setItem(r.id, { shortcut: normalizeShortcut(t) })}
                placeholder="eta" placeholderTextColor={gray[400]} autoCapitalize="none" autoCorrect={false}
                style={[q.input, { flex: 1, paddingVertical: 6 }]}
              />
              <Pressable onPress={() => remove(r.id)} accessibilityLabel="Delete quick reply" hitSlop={6} style={{ padding: 6 }}>
                <Trash2 size={16} color={gray[400]} strokeWidth={2} />
              </Pressable>
            </View>
            <Textarea
              value={r.text}
              onChangeText={t => setItem(r.id, { text: t })}
              rows={2}
              placeholder="We're on the way and should reach you in about 20 minutes."
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {r.images.map((url, i) => (
                <View key={url} style={{ position: 'relative' }}>
                  <Image source={{ uri: url }} accessibilityLabel={`Photo ${i + 1} of this reply`} style={{ width: 48, height: 48, borderRadius: 8 }} contentFit="cover" />
                  <Pressable onPress={() => setItem(r.id, { images: r.images.filter(u => u !== url) })}
                    accessibilityLabel={`Remove photo ${i + 1}`} hitSlop={6} style={q.removePhoto}>
                    <X size={12} color="#fff" strokeWidth={3} />
                  </Pressable>
                </View>
              ))}
              {r.images.length < MAX_QUICK_REPLY_PHOTOS && (
                <Pressable onPress={() => { void attach(r.id); }} disabled={upBusy === r.id}
                  style={[q.outlineBtn, { paddingHorizontal: 10, paddingVertical: 6 }, upBusy === r.id && { opacity: 0.5 }]}>
                  <ImagePlus size={14} color={gray[600]} strokeWidth={2.2} />
                  <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600] }}>
                    {upBusy === r.id ? 'Uploading…' : r.images.length ? 'Add more' : 'Add photos'}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        ))}
        {!!err && <Text style={q.err}>{err}</Text>}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Pressable onPress={add} style={q.outlineBtn}>
            <Plus size={16} color={gray[700]} strokeWidth={2.5} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Add a reply</Text>
          </Pressable>
          {dirty && (
            <>
              <Pressable onPress={save} disabled={busy} style={[q.primaryBtn, busy && { opacity: 0.5 }]}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#fff' }}>{busy ? 'Saving…' : 'Save changes'}</Text>
              </Pressable>
              <Pressable onPress={() => { setDraft(null); setErr(null); }} disabled={busy} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500] }}>Cancel</Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
    </SettingCard>
  );
}

// ─── MESSAGE TEMPLATES ───────────────────────────────────────────────────────

const TEMPLATE_STATUS_TONE: Record<string, [string, string]> = {
  APPROVED: ['#dcfce7', '#15803d'],
  PENDING:  ['#fef3c7', '#b45309'],
  REJECTED: ['#fee2e2', '#b91c1c'],
};

const CATEGORY_OPTS = [
  { value: 'UTILITY', label: 'Utility — booking updates, reminders' },
  { value: 'MARKETING', label: 'Marketing — offers, promotions' },
];
const LANGUAGE_OPTS = [
  { value: 'en_US', label: 'English' },
  { value: 'ms', label: 'Malay' },
  { value: 'zh_CN', label: 'Chinese (Simplified)' },
];

export function WaTemplatesCard({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const { data: settings } = useSettings(tenantId);
  const updateSettings = useUpdateSettings();
  const { data: tenantRow } = useTenant(tenantId);
  const { data: liveDomains = [] } = useTenantLiveDomainNames(tenantId);
  const realValues = useMemo(() => ({
    link: accountLinkPreview(liveDomains as string[], String((tenantRow as any)?.subdomain ?? '')),
    business: String((tenantRow as any)?.name ?? '').trim(),
  }), [liveDomains, tenantRow]);

  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', body: '', category: 'UTILITY', language: 'en_US' });
  const { data: account } = useQuery({
    queryKey: ['whatsapp-account', tenantId],
    queryFn: () => whatsappStatus(tenantId),
    enabled: !!tenantId,
    staleTime: 30_000,
  });
  const connected = account?.status === 'connected';
  const { data: templates = [], isLoading, error } = useQuery({
    queryKey: ['whatsapp-templates', tenantId],
    queryFn: () => listTemplates(tenantId),
    enabled: !!tenantId && connected,
    staleTime: 60_000,
  });

  const [slotChoice, setSlotChoice] = useState<Record<number, string>>({});
  const bodySlots = templateSlots(form.body);
  const compiled = compileTemplate(form.body, slotChoice);

  const submit = async () => {
    if (compiled.unset.length) { setErr('Choose a value for every placeholder first.'); return; }
    setErr(null); setBusy(true);
    try {
      const { text, mapping } = compileTemplate(form.body, slotChoice);
      const examples = mapping.map(k => REMINDER_VARS.find(v => v.key === k)?.sample ?? '');
      await createTemplate(tenantId, { ...form, body: text, examples });
      if (mapping.length) {
        const all = { ...((settings as any)?.wa_template_vars ?? {}) };
        all[form.name] = mapping;
        await updateSettings.mutateAsync({ tenantId, updates: { wa_template_vars: all } as any });
      }
      await qc.invalidateQueries({ queryKey: ['whatsapp-templates', tenantId] });
      setForm({ name: '', body: '', category: 'UTILITY', language: 'en_US' }); setSlotChoice({}); setAdding(false);
    } catch (e: any) { setErr(e?.message ?? 'Could not submit this template.'); }
    finally { setBusy(false); }
  };

  const remove = async (name: string) => {
    if (!(await ask(`Delete the template "${name}"?\n\nMessages already sent are unaffected, but you will not be able to send this wording again unless you submit it for approval once more.`))) return;
    setErr(null);
    try {
      await deleteTemplate(tenantId, name);
      await qc.invalidateQueries({ queryKey: ['whatsapp-templates', tenantId] });
    } catch (e: any) { setErr(e?.message ?? 'Could not delete this template.'); }
  };

  return (
    <SettingCard
      plan="whatsapp" title="Message templates"
      subtitle="WhatsApp only lets you write to a customer who has been quiet for over 24 hours using wording Meta approved first. Approval usually takes minutes to a day."
      action={connected && !adding
        ? <Button variant="secondary" size="sm" onPress={() => setAdding(true)}>New template</Button>
        : undefined}
    >
      {!connected ? (
        <Text style={q.greyNote}>Connect WhatsApp first — the card at the top of this tab.</Text>
      ) : (
        <View style={{ gap: 12 }}>
          {isLoading && <Text style={{ fontSize: 14, color: gray[400] }}>Loading…</Text>}
          {!!error && <Text style={q.err}>{(error as Error).message}</Text>}
          {!isLoading && !templates.length && <Text style={q.hint}>No templates yet.</Text>}
          {templates.map(t => {
            const tone = TEMPLATE_STATUS_TONE[t.status] ?? [gray[100], gray[500]];
            return (
              <View key={`${t.name}:${t.language}`} style={q.item}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], flexShrink: 1 }} numberOfLines={1}>{t.name}</Text>
                      <Text style={[q.tag, { backgroundColor: tone[0], color: tone[1] }]}>{String(t.status).toUpperCase()}</Text>
                      <Text style={{ fontSize: 10, color: gray[400] }}>{t.category} · {t.language}</Text>
                    </View>
                    <Text style={{ fontSize: 12, color: gray[600], marginTop: 4 }}>{templateBody(t)}</Text>
                    {t.status === 'REJECTED' && !!t.rejected_reason && (
                      <Text style={{ fontSize: 11, color: '#dc2626', marginTop: 4 }}>Rejected: {t.rejected_reason}</Text>
                    )}
                  </View>
                  <Pressable onPress={() => { void remove(t.name); }} hitSlop={6} style={{ padding: 6 }} accessibilityLabel="Delete template">
                    <Trash2 size={16} color={gray[400]} strokeWidth={2} />
                  </Pressable>
                </View>
              </View>
            );
          })}

          {adding ? (
            <View style={[q.item, { borderColor: '#dbeafe', backgroundColor: 'rgba(239,246,255,0.4)', gap: 12 }]}>
              <View style={{ flexDirection: 'row' }}>
                <Input label="Name" value={form.name} placeholder="booking_reminder" autoCapitalize="none" autoCorrect={false}
                  onChangeText={v => setForm(f => ({ ...f, name: v.toLowerCase().replace(/[^a-z0-9_]/g, '_') }))} />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <View style={{ flexGrow: 1, flexBasis: 200 }}>
                  <Select label="Type" title="TYPE" value={form.category} options={CATEGORY_OPTS}
                    onChange={v => setForm(f => ({ ...f, category: v }))} />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 200 }}>
                  <Select label="Language" title="LANGUAGE" value={form.language} options={LANGUAGE_OPTS}
                    onChange={v => setForm(f => ({ ...f, language: v }))} />
                </View>
              </View>
              <View>
                <Textarea label="Message" rows={3} value={form.body} onChangeText={v => setForm(f => ({ ...f, body: v }))}
                  placeholder="Hi {{1}}, your cleaning on {{2}} is confirmed. Reply here if you need to change it." />
                <Text style={[q.tiny, { marginTop: 4 }]}>
                  Use {'{{1}}'}, {'{{2}}'} for the parts that change, then choose what each one holds below.
                  The numbers are yours — any order, and you can skip them.
                </Text>
              </View>
              {bodySlots.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={{ fontSize: 11, fontWeight: '500', color: gray[600] }}>What goes in each placeholder</Text>
                  {bodySlots.map(n => (
                    <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontFamily: mono, fontSize: 11, fontWeight: '700', color: gray[700], width: 48 }}>{`{{${n}}}`}</Text>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Select value={slotChoice[n] ?? ''} placeholder="Choose a value…" title={`{{${n}}}`}
                          options={[{ value: '', label: 'Choose a value…' }, ...REMINDER_VARS.map(v => ({ value: v.key, label: v.label }))]}
                          onChange={v => setSlotChoice(prev => ({ ...prev, [n]: v }))} />
                      </View>
                    </View>
                  ))}
                </View>
              )}
              {compiled.unset.length > 0 && (
                <Text style={q.amberBox}>
                  Choose a value for {compiled.unset.map(n => `{{${n}}}`).join(', ')} — WhatsApp rejects a
                  placeholder with nothing behind it.
                </Text>
              )}
              {bodySlots.length > 0 && compiled.unset.length === 0 && (
                <View style={{ borderRadius: 8, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Text style={q.cap}>META’S REVIEWER WILL SEE</Text>
                  <Text style={{ fontSize: 11, color: gray[600] }}>
                    {previewReminder(form.body, n => slotChoice[n], realValues)}
                  </Text>
                </View>
              )}
              {form.category === 'MARKETING' && (
                <Text style={[q.amberBox, { borderWidth: 0 }]}>
                  Marketing templates are reviewed more strictly, cost more to send, and may only go to customers who agreed to receive offers.
                </Text>
              )}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Button variant="primary" size="sm" loading={busy} onPress={submit}>Submit for approval</Button>
                <Button variant="secondary" size="sm" onPress={() => { setAdding(false); setErr(null); }}>Cancel</Button>
              </View>
            </View>
          ) : null}
          {!!err && <Text style={q.err}>{err}</Text>}
        </View>
      )}
    </SettingCard>
  );
}

// ─── PAYMENT / BOOKING REMINDERS ─────────────────────────────────────────────

const REMINDER_KINDS = {
  payment: {
    title: 'Payment reminders',
    subtitle: 'After a job is finished with money still owing, message the customer on WhatsApp with a link to pay.',
    toggleLabel: 'Send payment reminders',
    toggleHint: 'Sent only for completed bookings that are still unpaid or part-paid. Cancelled bookings are never chased.',
    enabled: 'wa_payment_reminder_enabled',
    template: 'wa_payment_reminder_template',
    language: 'wa_payment_reminder_language',
    firstKey: 'wa_payment_reminder_delay_hours',
    firstLabel: 'First reminder — hours after the visit ends',
    firstDefault: 3,
    secondKey: 'wa_payment_reminder_followup_days',
    secondLabel: 'Follow-up — days later (0 = none)',
    secondDefault: 0,
    note: 'Counted from when the visit was scheduled to end, not from when the crew marked it complete — a 9–11am job with a 1-hour delay is chased at 12pm. The job must still be marked complete to be chased at all. Each reminder is sent at most once per booking. If the customer messaged you within the last 24 hours it goes as an ordinary message at no cost; otherwise the template is used, which WhatsApp charges for.',
  },
  booking: {
    title: 'Booking reminders',
    subtitle: 'Before a booking, remind the customer on WhatsApp that it is coming up.',
    toggleLabel: 'Send booking reminders',
    toggleHint: 'Sent for upcoming bookings that have not been cancelled. Never sent for a booking that has already started.',
    enabled: 'wa_booking_reminder_enabled',
    template: 'wa_booking_reminder_template',
    language: 'wa_booking_reminder_language',
    firstKey: 'wa_booking_reminder_lead_hours',
    firstLabel: 'First reminder — hours before the booking',
    firstDefault: 24,
    secondKey: 'wa_booking_reminder_second_hours',
    secondLabel: 'Second reminder — hours before (0 = none)',
    secondDefault: 0,
    note: 'Each reminder is sent at most once per booking, and when both are due only the nearer one goes. If the customer messaged you within the last 24 hours it goes as an ordinary message at no cost; otherwise the template is used, which WhatsApp charges for.',
  },
} as const;

export function WaPaymentReminderCard({ tenantId, kind = 'payment' }: { tenantId: string; kind?: keyof typeof REMINDER_KINDS }) {
  const K = REMINDER_KINDS[kind];
  const { data: tenantRow } = useTenant(tenantId);
  const { data: liveDomains = [] } = useTenantLiveDomainNames(tenantId);
  const realValues = useMemo(() => ({
    link: accountLinkPreview(liveDomains as string[], String((tenantRow as any)?.subdomain ?? '')),
    business: String((tenantRow as any)?.name ?? '').trim(),
  }), [liveDomains, tenantRow]);

  const { data: s } = useSettings(tenantId);
  const update = useUpdateSettings();
  const set = (updates: Record<string, unknown>) => update.mutateAsync({ tenantId, updates: updates as any });
  const cfg = s as any;

  const { data: account } = useQuery({
    queryKey: ['whatsapp-account', tenantId],
    queryFn: () => whatsappStatus(tenantId),
    enabled: !!tenantId,
    staleTime: 30_000,
  });
  const connected = account?.status === 'connected';
  const { data: templates = [] } = useQuery({
    queryKey: ['whatsapp-templates', tenantId],
    queryFn: () => listTemplates(tenantId),
    enabled: !!tenantId && connected,
    staleTime: 60_000,
  });
  const approved = templates.filter((t: WaTemplate) => t.status === 'APPROVED');
  const on = cfg?.[K.enabled] === true;

  const preview = () => {
    const chosen = approved.find((x: WaTemplate) => x.name === cfg?.[K.template]);
    if (!chosen) {
      return (
        <Text style={[q.tiny, { marginTop: 4 }]}>
          Pick a template and you can choose what goes in each {'{{1}}'}, {'{{2}}'} and so on.
        </Text>
      );
    }
    const body = templateBody(chosen);
    const slots = templateSlots(body);
    const mapping: string[] | undefined = (cfg?.wa_template_vars ?? {})[chosen.name];
    const meaningOf = (n: number) =>
      REMINDER_VARS.find(v => v.key === (mapping ? mapping[n - 1] : REMINDER_VARS[n - 1]?.key));
    const keyFor = (n: number) => meaningOf(n)?.key;
    const unset = slots.filter(n => !meaningOf(n));
    return (
      <View style={{ marginTop: 8, gap: 8 }}>
        {slots.length === 0 ? (
          <Text style={q.tiny}>This template has no placeholders — it sends exactly as written.</Text>
        ) : (
          <View style={{ borderRadius: 8, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[100], paddingHorizontal: 12, paddingVertical: 10 }}>
            <Text style={[q.cap, { marginBottom: 8 }]}>WHAT GOES IN EACH PLACEHOLDER</Text>
            <View style={{ gap: 6 }}>
              {slots.map(n => (
                <View key={n} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                  <Text style={{ fontFamily: mono, fontSize: 11, fontWeight: '700', color: gray[700] }}>{`{{${n}}}`}</Text>
                  <Text style={{ fontSize: 11, color: gray[400] }}>→</Text>
                  <Text style={[{ fontSize: 11, flexShrink: 1 }, meaningOf(n) ? { color: gray[600] } : { color: '#dc2626', fontWeight: '600' }]}>
                    {meaningOf(n)?.label ?? 'nothing — there is no value for this slot'}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
        {unset.length > 0 && (
          <Text style={{ fontSize: 11, color: '#b91c1c', backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' }}>
            {unset.map(n => `{{${n}}}`).join(', ')} has nothing to fill it, so WhatsApp will reject
            the message and the reminder will not go out. Choose a value for every placeholder.
          </Text>
        )}
        {slots.length > 0 && unset.length === 0 && (
          <View>
            <Text style={[q.cap, { marginBottom: 4 }]}>THE CUSTOMER SEES</Text>
            <Text style={{ fontSize: 11, color: gray[600], backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' }}>
              {previewReminder(body, keyFor, realValues)}
            </Text>
          </View>
        )}
        <Text style={q.tiny}>
          Set when the template was created, so there is nothing to do here. “Balance due” is the
          real amount still owed: the same figure the Pay button charges and their account page shows.
        </Text>
      </View>
    );
  };

  return (
    <SettingCard plan="whatsapp" title={K.title} subtitle={K.subtitle}>
      {!connected ? (
        <Text style={q.greyNote}>Connect WhatsApp first — the card at the top of this tab.</Text>
      ) : (
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{K.toggleLabel}</Text>
              <Text style={[q.hint, { marginTop: 2 }]}>{K.toggleHint}</Text>
            </View>
            <Toggle on={on} onChange={v => { void set({ [K.enabled]: v }); }} />
          </View>

          {on && (
            <View style={{ gap: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: gray[100] }}>
              <View>
                <Select label="Approved template to send" title="TEMPLATE"
                  value={cfg?.[K.template] ?? ''} placeholder="Choose a template…"
                  options={[{ value: '', label: 'Choose a template…' }, ...approved.map((t: WaTemplate) => ({ value: t.name, label: `${t.name} (${t.language})` }))]}
                  onChange={v => {
                    const t = approved.find((x: WaTemplate) => x.name === v);
                    void set({ [K.template]: v, [K.language]: t?.language ?? 'en_US' });
                  }} />
                {!approved.length && (
                  <Text style={{ fontSize: 11, color: '#b45309', marginTop: 4 }}>
                    No approved templates yet. Create one above and wait for Meta to approve it.
                  </Text>
                )}
                {preview()}
              </View>

              <View style={{ flexDirection: 'row', gap: 12 }}>
                <NumberSetting label={K.firstLabel} value={cfg?.[K.firstKey] ?? K.firstDefault}
                  onChange={n => { void set({ [K.firstKey]: n }); }} />
                <NumberSetting label={K.secondLabel} value={cfg?.[K.secondKey] ?? K.secondDefault}
                  onChange={n => { void set({ [K.secondKey]: n }); }} />
              </View>

              <Text style={[q.tiny, { backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, overflow: 'hidden' }]}>{K.note}</Text>
            </View>
          )}
        </View>
      )}
    </SettingCard>
  );
}

/** The web's <Input type="number" min={0}> that saves on every change:
 *  Math.max(0, Number(v) || 0). An emptied box shows blank while typing. */
function NumberSetting({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Label>{label}</Label>
      <TextInput keyboardType="number-pad" value={text ?? String(value)} placeholderTextColor={gray[400]}
        onChangeText={t => { setText(t); onChange(Math.max(0, Number(t) || 0)); }}
        onBlur={() => setText(null)}
        style={q.input} />
    </View>
  );
}

const q = StyleSheet.create({
  hint: { fontSize: 12, color: gray[500], lineHeight: 17 },
  tiny: { fontSize: 11, color: gray[500], lineHeight: 16 },
  err: { fontSize: 12, color: '#dc2626' },
  cap: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5, color: gray[400], marginBottom: 4 },
  item: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 12, gap: 8 },
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  removePhoto: { position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, backgroundColor: gray[700], borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  primaryBtn: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: blue },
  tag: { fontSize: 9, fontWeight: '700', letterSpacing: 0.5, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  greyNote: { fontSize: 12, color: gray[500], backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  amberBox: { fontSize: 11, color: '#b45309', backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
});
