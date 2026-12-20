// Settings → Reviews, as the web's ReviewsSettings: the review switches, the
// Google review handoff and the moderation queue (approve / reject / restore /
// reply / delete).
import { format } from 'date-fns';
import { ArrowUp, CheckCircle2, MessageSquare, Star, Trash2, Users, XCircle } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ask } from '../../dialogs';
import { Select } from '../../form';
import { blue, gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { useDeleteReview, useReplyReview, useReviews, useUpdateReviewStatus, type Review } from '../../web/settingsData';
import { c, SectionColumn, SettingCard, Spinner, Toggle } from './common';

type Tab = 'pending' | 'approved' | 'rejected';

export function ReviewsSettings({ tenantId }: { tenantId: string }) {
  const { data: settings } = useSettings(tenantId);
  const update = useUpdateSettings();
  const { data: reviews = [], isLoading } = useReviews(tenantId);
  const setStatus = useUpdateReviewStatus();
  const del = useDeleteReview();
  const reply = useReplyReview();
  const [tab, setTab] = useState<Tab>('pending');

  // Persisted moderation settings live in app_settings (EAV). Default both
  // flags to sensible values when missing so the toggles never flicker.
  const reviewSettings = ((settings as any)?.review_settings ?? {}) as {
    enabled?: boolean; auto_publish?: boolean; min_rating?: number
    google_review_url?: string; google_threshold?: number; nudge_enabled?: boolean
  };
  const enabled = reviewSettings.enabled !== false;
  const autoPublish = reviewSettings.auto_publish === true;
  const minRating = reviewSettings.min_rating ?? 1;
  const googleUrl = reviewSettings.google_review_url ?? '';
  const googleThresh = reviewSettings.google_threshold ?? 4;
  const nudgeEnabled = reviewSettings.nudge_enabled !== false;
  // Draft the Google link locally so we only persist on blur.
  const [googleDraft, setGoogleDraft] = useState(googleUrl);
  useEffect(() => { setGoogleDraft(googleUrl); }, [googleUrl]);
  const saveReview = (patch: Partial<typeof reviewSettings>) =>
    update.mutate({ tenantId, updates: { review_settings: { ...reviewSettings, ...patch } } as any });

  const buckets = useMemo(() => {
    const b: Record<Tab, Review[]> = { pending: [], approved: [], rejected: [] };
    for (const r of reviews) {
      const s: Review['status'] = (['pending', 'approved', 'rejected'] as const).includes(r.status as any) ? r.status : 'pending';
      b[s].push(r);
    }
    return b;
  }, [reviews]);
  const visible = buckets[tab];

  return (
    <SectionColumn max={768}>
      {/* ── Settings card ── */}
      <SettingCard plan="reviews" title="Reviews Settings" subtitle="Configure how customers can leave and view reviews">
        <View>
          <ToggleRow label="Enable Reviews" sub="Allow customers to leave reviews after their booking"
            on={enabled} onChange={v => saveReview({ enabled: v })} />
          <ToggleRow label="Auto-publish reviews" sub="Skip the moderation queue — risky if you don't trust every customer"
            on={autoPublish} onChange={v => saveReview({ auto_publish: v })} disabled={!enabled} />
          <View style={[r.row, r.border]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={r.label}>Minimum rating to show on site</Text>
              <Text style={c.hint}>Approved reviews below this rating stay hidden</Text>
            </View>
            <Off off={!enabled}>
              <Select compact value={String(minRating)} title="MINIMUM RATING"
                options={[1, 2, 3, 4, 5].map(n => ({ value: String(n), label: `${n} ★ and up` }))}
                onChange={v => saveReview({ min_rating: Number(v) })} />
            </Off>
          </View>
          <ToggleRow label="Ask for a review after the job is done"
            sub="Show a reminder on the customer's account when a completed booking hasn't been reviewed"
            on={nudgeEnabled} onChange={v => saveReview({ nudge_enabled: v })} disabled={!enabled} last />
        </View>
      </SettingCard>

      {/* ── Google review handoff ── */}
      <SettingCard plan="reviews" title="Google Review Handoff" subtitle="Send only your happiest customers to Google — keep complaints private">
        <View>
          <View style={[{ paddingVertical: 12 }, r.border]}>
            <Text style={[r.label, { marginBottom: 4 }]}>Google review link</Text>
            <Text style={[c.hint, { marginBottom: 8 }]}>Your Google Business "write a review" URL. Leave blank to turn the handoff off.</Text>
            <TextInput keyboardType="url" autoCapitalize="none" autoCorrect={false} placeholder="https://g.page/r/…/review" placeholderTextColor={gray[400]}
              value={googleDraft} editable={enabled}
              onChangeText={setGoogleDraft}
              onBlur={() => { const v = googleDraft.trim(); if (v !== googleUrl) saveReview({ google_review_url: v }); }}
              style={[c.input, !enabled && { opacity: 0.5 }]} />
          </View>
          <View style={[r.row, { paddingVertical: 12 }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={r.label}>Send to Google when rating is</Text>
              <Text style={c.hint}>Lower ratings stay private on your dashboard</Text>
            </View>
            <Off off={!enabled || !googleDraft.trim()}>
              <Select compact value={String(googleThresh)} title="SEND TO GOOGLE"
                options={[3, 4, 5].map(n => ({ value: String(n), label: `${n} ★ and up` }))}
                onChange={v => saveReview({ google_threshold: Number(v) })} />
            </Off>
          </View>
        </View>
      </SettingCard>

      {/* ── Moderation queue ── */}
      <SettingCard plan="reviews" title="Moderation Queue" subtitle="Approve or reject reviews submitted by customers">
        <View style={r.tabs}>
          {([
            { key: 'pending', label: 'Pending', tone: '#b45309' },
            { key: 'approved', label: 'Approved', tone: '#047857' },
            { key: 'rejected', label: 'Rejected', tone: '#b91c1c' },
          ] as const).map(t => (
            <Pressable key={t.key} onPress={() => setTab(t.key)} style={[r.tab, tab === t.key && r.tabOn]}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: tab === t.key ? gray[900] : t.tone }}>{t.label}</Text>
              <Text style={[r.count, { backgroundColor: tab === t.key ? gray[100] : 'rgba(255,255,255,0.7)', color: tab === t.key ? gray[700] : t.tone }]}>
                {buckets[t.key].length}
              </Text>
            </Pressable>
          ))}
        </View>

        {isLoading ? (
          <View style={{ alignItems: 'center', paddingVertical: 40 }}><Spinner size={24} /></View>
        ) : visible.length === 0 ? (
          <View style={{ paddingVertical: 48, alignItems: 'center' }}>
            <MessageSquare size={40} color={gray[300]} strokeWidth={1.5} style={{ marginBottom: 8 }} />
            <Text style={{ fontSize: 14, color: gray[500], textAlign: 'center' }}>
              {tab === 'pending' && 'No reviews waiting for moderation.'}
              {tab === 'approved' && 'No approved reviews yet.'}
              {tab === 'rejected' && 'Nothing in the rejected bin.'}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {visible.map(rv => (
              <ReviewRow key={rv.id} review={rv} tab={tab}
                onApprove={() => setStatus.mutate({ tenantId, id: rv.id, status: 'approved' })}
                onReject={() => setStatus.mutate({ tenantId, id: rv.id, status: 'rejected' })}
                onRestore={() => setStatus.mutate({ tenantId, id: rv.id, status: 'pending' })}
                onDelete={async () => { if (await ask('Delete this review permanently?')) del.mutate({ tenantId, id: rv.id }); }}
                onReply={(text) => reply.mutate({ tenantId, id: rv.id, reply: text })}
              />
            ))}
          </View>
        )}
      </SettingCard>
    </SectionColumn>
  );
}

function Off({ off, children }: { off: boolean; children: ReactNode }) {
  return <View pointerEvents={off ? 'none' : 'auto'} style={off ? { opacity: 0.5 } : undefined}>{children}</View>;
}

function ToggleRow({ label, sub, on, onChange, disabled, last }: {
  label: string; sub: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; last?: boolean
}) {
  return (
    <View style={[r.row, !last && r.border, disabled && { opacity: 0.5 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={r.label}>{label}</Text>
        <Text style={c.hint}>{sub}</Text>
      </View>
      <Toggle on={on} onChange={disabled ? undefined : onChange} />
    </View>
  );
}

const TINTS: [string, string][] = [['#dbeafe', '#1d4ed8'], ['#f3e8ff', '#7e22ce'], ['#d1fae5', '#047857'],
  ['#fef3c7', '#b45309'], ['#fce7f3', '#be185d'], ['#e0e7ff', '#4338ca']];

function ReviewRow({ review, tab, onApprove, onReject, onRestore, onDelete, onReply }: {
  review: Review; tab: Tab
  onApprove: () => void; onReject: () => void; onRestore: () => void; onDelete: () => void
  onReply: (text: string) => void
}) {
  // Avatar tint — derived from the first letter.
  const initial = (review.customer_name || '?').trim().charAt(0).toUpperCase();
  const [tbg, tfg] = TINTS[initial.charCodeAt(0) % TINTS.length];
  const dateLabel = format(new Date(review.created_at), 'MMM d, yyyy');

  const [replyOpen, setReplyOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState(review.reply_text ?? '');
  useEffect(() => { setReplyDraft(review.reply_text ?? ''); }, [review.reply_text]);

  return (
    <View style={r.card}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={[r.avatar, { backgroundColor: tbg }]}><Text style={{ fontSize: 14, fontWeight: '700', color: tfg }}>{initial}</Text></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], flexShrink: 1 }} numberOfLines={1}>{review.customer_name}</Text>
            <View style={{ flexDirection: 'row', gap: 2 }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Star key={i} size={14} strokeWidth={0} color={i < review.rating ? '#fbbf24' : gray[200]} fill={i < review.rating ? '#fbbf24' : gray[200]} />
              ))}
            </View>
            {review.verified && (
              <View style={[r.pill, { backgroundColor: '#ecfdf5' }]}>
                <CheckCircle2 size={12} color="#059669" strokeWidth={2.5} />
                <Text style={{ fontSize: 10, fontWeight: '700', color: '#059669', letterSpacing: 0.5 }}>VERIFIED</Text>
              </View>
            )}
            {!!review.service_name && (
              <View style={[r.pill, { backgroundColor: gray[100] }]}><Text style={{ fontSize: 10, fontWeight: '500', color: gray[500] }}>{review.service_name}</Text></View>
            )}
            <Text style={{ fontSize: 11, color: gray[400], marginLeft: 'auto' }}>{dateLabel}</Text>
          </View>
          {!!review.customer_email && <Text style={{ fontSize: 11, color: gray[500], marginBottom: 8 }} numberOfLines={1}>{review.customer_email}</Text>}
          {!!review.assignees?.length && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <Users size={14} color={gray[400]} strokeWidth={2} />
              {review.assignees.map((a, i) => (
                <View key={i} style={[r.pill, { backgroundColor: a.role === 'Team' ? '#eff6ff' : '#faf5ff' }]}>
                  <Text style={{ fontSize: 10, fontWeight: '500', color: a.role === 'Team' ? '#2563eb' : '#9333ea' }}>{a.role} · {a.name}</Text>
                </View>
              ))}
            </View>
          )}
          <Text style={{ fontSize: 14, color: gray[700], lineHeight: 21 }}>{review.review_text}</Text>
          <View style={r.actions}>
            {tab === 'pending' && (
              <>
                <Act onPress={onApprove} bg="#059669" fg="#fff" icon={<CheckCircle2 size={14} color="#fff" strokeWidth={2.5} />} label="Approve" />
                <Act onPress={onReject} bg="#fff" fg="#b91c1c" ring="#fecaca" icon={<XCircle size={14} color="#b91c1c" strokeWidth={2.5} />} label="Reject" />
              </>
            )}
            {tab === 'approved' && (
              <>
                <Act onPress={onReject} bg="#fff" fg="#b91c1c" ring="#fecaca" icon={<XCircle size={14} color="#b91c1c" strokeWidth={2.5} />} label="Unpublish" />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 4 }}>
                  <CheckCircle2 size={12} color="#047857" strokeWidth={2.5} />
                  <Text style={{ fontSize: 11, color: '#047857' }}>Live on /site</Text>
                </View>
              </>
            )}
            {tab === 'rejected' && (
              <Act onPress={onRestore} bg="#fff" fg={gray[700]} ring={gray[200]} icon={<ArrowUp size={14} color={gray[700]} strokeWidth={2.5} />} label="Back to pending" />
            )}
            <Act onPress={() => setReplyOpen(o => !o)} bg="#fff" fg={replyOpen ? gray[900] : gray[600]} ring={replyOpen ? gray[300] : gray[200]}
              icon={<MessageSquare size={14} color={replyOpen ? gray[900] : gray[600]} strokeWidth={2.5} />} label={review.reply_text ? 'Edit reply' : 'Reply'} />
            <Pressable onPress={onDelete} hitSlop={6} accessibilityLabel="Delete permanently" style={{ paddingHorizontal: 8, paddingVertical: 6, marginLeft: 'auto' }}>
              <Trash2 size={14} color={gray[400]} strokeWidth={2} />
            </Pressable>
          </View>

          {!!review.reply_text && !replyOpen && (
            <View style={{ marginTop: 12, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: gray[200] }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: gray[500], marginBottom: 2 }}>Your reply</Text>
              <Text style={{ fontSize: 14, color: gray[700], lineHeight: 21 }}>{review.reply_text}</Text>
            </View>
          )}

          {replyOpen && (
            <View style={{ marginTop: 12, gap: 8 }}>
              <TextInput value={replyDraft} onChangeText={t => setReplyDraft(t.slice(0, 1000))} multiline textAlignVertical="top"
                placeholder="Write a public reply — it shows under this review on your site…" placeholderTextColor={gray[400]}
                style={[c.input, { minHeight: 78 }]} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Pressable onPress={() => { onReply(replyDraft); setReplyOpen(false); }} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: gray[900] }}>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: '#fff' }}>{review.reply_text ? 'Update reply' : 'Post reply'}</Text>
                </Pressable>
                <Pressable onPress={() => { setReplyDraft(review.reply_text ?? ''); setReplyOpen(false); }} hitSlop={6}>
                  <Text style={{ fontSize: 12, color: gray[400] }}>Cancel</Text>
                </Pressable>
                {!!review.reply_text && (
                  <Pressable onPress={() => { onReply(''); setReplyOpen(false); }} hitSlop={6} style={{ marginLeft: 'auto' }}>
                    <Text style={{ fontSize: 12, color: '#f87171' }}>Remove reply</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

function Act({ onPress, bg, fg, ring, icon, label }: { onPress: () => void; bg: string; fg: string; ring?: string; icon: ReactNode; label: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [r.act, { backgroundColor: bg }, ring ? { borderWidth: 1, borderColor: ring } : null, pressed && { opacity: 0.8 }]}>
      {icon}
      <Text style={{ fontSize: 12, fontWeight: '600', color: fg }}>{label}</Text>
    </Pressable>
  );
}

const r = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12 },
  border: { borderBottomWidth: 1, borderBottomColor: gray[100] },
  label: { fontSize: 14, fontWeight: '500', color: gray[900] },
  tabs: { flexDirection: 'row', gap: 4, marginBottom: 16, backgroundColor: gray[100], borderRadius: 12, padding: 4 },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 6, paddingVertical: 7, borderRadius: 8 },
  tabOn: { backgroundColor: '#fff', elevation: 1, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  count: { fontSize: 10, fontWeight: '700', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, padding: 14 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: gray[100] },
  act: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
});
void blue;
