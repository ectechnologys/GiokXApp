// One appointment, exactly like a row of the web's "My appointments" card:
// everything (chat, pay, add-ons, photos, cancel, crew times, rating) happens
// inside the row, with no separate detail page.
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { CalendarClock, CalendarPlus, Camera, CheckCircle2, Clock, CreditCard, Download, ExternalLink, MapPin, Plus, Star, Users, X, Zap } from 'lucide-react-native';
import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CrewModal } from '@/components/booking/Crew';
import { AddonPickerSheet, BookingPaySheet } from '@/components/booking/BookingSheets';
import { RescheduleSheet } from '@/components/booking/RescheduleSheet';
import { VanPills, markBookingPaid, usePayment } from '@/components/booking/Extras';
import { CARD_MIN, cardLabel } from '@/lib/cards';
import { Badge } from '@/components/web';
import type { CustomerBooking } from '@/lib/api';
import { bookingCreditMax, deleteBookingPhoto, getAddonOptions, isImageUrl, pickPhoto, rescheduleDays, startBookingPayment, submitReview, uploadBookingPhoto, type MyReview, type RescheduleMove } from '@/lib/extras';
import { fmtBookingDate, fmtBookingTime, getLang, t, useT } from '@/lib/i18n';
import { queryClient, useCoins } from '@/lib/queries';
import { addBookingReminder, isUpcoming } from '@/lib/reminder';
import { accent, accentDeep, bf, gray } from '@/lib/theme';
import { openLight } from '@/lib/payReturn';

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';
const STAR = '#e0a526';
// Whole ringgit without ".00" (RM 90); cents only when there are some.
const money = (n: number) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return `RM ${v.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

const MAX_PHOTOS = 5;

export function formatBookingId(id?: string | null): string {
  const hex = (id ?? '').replace(/-/g, '').slice(0, 8).toUpperCase();
  return hex ? `BK-${hex}` : '';
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function fmtTeamStamp(iso: string, timeFormat: '12h' | '24h') {
  const d = new Date(iso);
  const date = getLang() === 'zh'
    ? `${d.getMonth() + 1}月${d.getDate()}日 周${'日一二三四五六'[d.getDay()]}`
    : d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${date} · ${fmtBookingTime(`${d.getHours()}:${d.getMinutes()}`, timeFormat)}`;
}

const refresh = () => Promise.all([
  queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  queryClient.invalidateQueries({ queryKey: ['coins'] }),
]);

export const BookingRow = memo(function BookingRow({ b, token, timeFormat, muted, canAdd, onCancel, cancelling, review, googleUrl, googleThreshold, tenantName }: {
  b: CustomerBooking;
  token: string;
  timeFormat: '12h' | '24h';
  muted?: boolean;
  /** Add-ons: upcoming bookings only, like the web (past ones get no Add). */
  canAdd?: boolean;
  onCancel?: (b: CustomerBooking) => void;
  cancelling?: boolean;
  review?: MyReview;
  googleUrl?: string;
  googleThreshold?: number;
  tenantName?: string;
}) {
  const insets = useSafeAreaInsets();
  const { lang, name: sName } = useT();
  const isCancelled = b.status === 'cancelled';
  // The Add-on sheet's list (and prices) is fetched as the card shows, so
  // tapping "Add-on" opens it filled instead of waiting on the server.
  const addable = !!canAdd && !isCancelled && !b.team_completed_at;
  useEffect(() => {
    if (addable) void queryClient.prefetchQuery({ queryKey: ['addon-options', b.id], queryFn: () => getAddonOptions(token, b.id), staleTime: 60_000 });
  }, [addable, b.id, token]);
  const photos = (b.attachment_urls ?? []).filter(u => u && isImageUrl(u));
  const paid = b.payment_status === 'paid' || b.payment_status === 'cash';
  // The invoice, as the web account page: paid, paid in full by credit
  // ('redemption' with nothing left to pay), or a settled booking cancelled
  // since (its invoice stays) (2026-12-17).
  const settled = paid || b.payment_status === 'redemption';
  const hasInvoice = paid || (b.payment_status === 'redemption' && !(b.outstanding_amount > 0)) || (isCancelled && settled);
  const partialRedeem = b.payment_status === 'redemption' && b.outstanding_amount > 0;
  const showRedemptionTag = b.redeemed_amount > 0 && b.payment_status !== 'redemption';
  const addr = [[b.unit_number, b.address].filter(Boolean).join(', '), [b.postcode, b.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

  const pay = usePayment(token);
  const [paying, setPaying] = useState(false);
  const [payMsg, setPayMsg] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  // A paid booking rescheduled somewhere dearer: pay the difference first;
  // the booking moves once that payment goes through.
  const [movePay, setMovePay] = useState<{ shown: CustomerBooking; move: RescheduleMove } | null>(null);
  // Three buttons share the photo row when Reschedule shows: tighter padding.
  const moveBtn = !!b.can_reschedule && !muted;
  const [crewOpen, setCrewOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [revRating, setRevRating] = useState(0);
  const [revText, setRevText] = useState('');
  const [revBusy, setRevBusy] = useState(false);
  const [revErr, setRevErr] = useState<string | null>(null);

  // Credit toward the balance (2026-12-23): the Pay sheet opens for it too.
  const coins = useCoins().data;
  const creditMax = bookingCreditMax(b, coins?.redeem ? { enabled: coins.redeem.enabled, whole: coins.redeem.whole !== false, balance: Math.max(0, Number(coins.balance ?? 0)) } : null);
  const doPay = async () => {
    setPayMsg(null);
    // With a saved card: the web "Pay for booking" sheet (card or another way).
    if ((pay.card && b.outstanding_amount >= CARD_MIN) || creditMax > 0) { setPayOpen(true); return; }
    setPaying(true);
    try {
      const out = await pay.run(byCard => startBookingPayment(token, b.id, byCard), b.outstanding_amount, () => markBookingPaid(b.id));
      if (out === 'cancelled') return;
      setPayMsg(out === 'done' ? t('Payment received — your booking is now marked paid.') : t("The payment didn't complete — nothing was charged."));
    } catch (e) {
      setPayMsg((e as Error).message);
    } finally {
      setPaying(false);
    }
  };

  const addPhoto = () => {
    const go = (src: 'camera' | 'library') => async () => {
      setPhotoErr(null);
      try {
        const f = await pickPhoto(src);
        if (!f) return;
        setUploading(true);
        await uploadBookingPhoto(token, b.id, f);
        await refresh();
      } catch (e) {
        setPhotoErr((e as Error).message);
      } finally {
        setUploading(false);
      }
    };
    Alert.alert(t('Add photo'), undefined, [
      { text: t('Take photo'), onPress: go('camera') },
      { text: t('Choose from gallery'), onPress: go('library') },
      { text: t('Cancel'), style: 'cancel' },
    ]);
  };

  const removePhoto = (url: string) => {
    Alert.alert(t('Remove this photo?'), undefined, [
      { text: t('Keep'), style: 'cancel' },
      {
        text: t('Remove'), style: 'destructive', onPress: async () => {
          setViewing(null); setDeleting(url); setPhotoErr(null);
          try { await deleteBookingPhoto(token, b.id, url); await refresh(); }
          catch (e) { setPhotoErr((e as Error).message); }
          finally { setDeleting(null); }
        },
      },
    ]);
  };

  const sendReview = async () => {
    if (revBusy) return;
    setRevBusy(true); setRevErr(null);
    try {
      await submitReview(token, b.id, revRating, revText.trim());
      await queryClient.invalidateQueries({ queryKey: ['my-reviews'] });
    } catch (e) {
      setRevErr(e instanceof Error ? e.message : t('Could not submit review'));
    } finally {
      setRevBusy(false);
    }
  };

  const dim = isCancelled || muted;
  const d = new Date(`${b.booking_date.slice(0, 10)}T00:00:00`);
  const zh = lang === 'zh';
  const dow = zh ? '周日 周一 周二 周三 周四 周五 周六'.split(' ')[d.getDay()] : 'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d.getDay()];
  const mon = zh ? `${d.getMonth() + 1}月` : 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getMonth()];
  const hasCrew = (b.assignees?.length ?? 0) > 0;
  const upcoming = isUpcoming(b);
  return (
    <View style={[styles.row, dim ? styles.rowDim : null]}>
      {/* Date tile · service · time and booking number · status pills */}
      <View style={styles.top}>
        <View style={[styles.dateTile, (dim || !upcoming) && styles.dateTileDim]}>
          <Text style={[styles.dateDow, (dim || !upcoming) && { color: bf.muted }]}>{dow.toUpperCase()}</Text>
          <Text style={[styles.dateDay, (dim || !upcoming) && { color: bf.ink }]}>{d.getDate()}</Text>
          <Text style={[styles.dateMon, (dim || !upcoming) && { color: bf.muted }]}>{mon.toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
          <Text style={[styles.nameText, isCancelled && { textDecorationLine: 'line-through', color: bf.muted }]} numberOfLines={2}>{sName(b.service_name)}</Text>
          <View style={styles.meta}>
            <Clock size={13} color={bf.muted} strokeWidth={2.2} />
            <Text style={styles.metaText}>{fmtBookingTime(b.start_time, timeFormat)}</Text>
            <Text style={styles.metaDot}>·</Text>
            <Text style={styles.bkId}>{formatBookingId(b.id)}</Text>
          </View>
          <View style={styles.badges}>
            <Badge label={t(cap(b.status))} tone={b.status} />
            {!isCancelled && (
              <>
                <Badge label={t(cap(b.payment_status))} tone={b.payment_status} />
                {showRedemptionTag && <Badge label={t('Redemption')} tone="redemption" />}
                {partialRedeem && <Badge label={t('Unpaid')} tone="unpaid" />}
              </>
            )}
          </View>
        </View>
      </View>

      {addr ? (
        <View style={styles.addr}>
          <MapPin size={14} color={bf.muted} strokeWidth={2.2} style={{ marginTop: 1 }} />
          <Text style={styles.addrText} numberOfLines={2}>{addr}</Text>
        </View>
      ) : null}

      {(b.addons.length > 0 || (canAdd && !isCancelled && !b.team_completed_at)) && (
        <View style={styles.addons}>
          {b.addons.map((n, i) => (
            <View key={i} style={styles.addonPill}><Plus size={11} color={accentDeep} strokeWidth={2.6} /><Text style={styles.addonText}>{n}</Text></View>
          ))}
          {canAdd && !isCancelled && !b.team_completed_at && (
            <Pressable onPress={() => setAddOpen(true)} style={styles.addBtn} accessibilityLabel={t('Add add-ons')}>
              <Plus size={12} color={accentDeep} strokeWidth={2.75} /><Text style={styles.addBtnText}>{t('Add-on')}</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Quick actions */}
      {(hasCrew || hasInvoice || upcoming) && (
        <View style={styles.actions}>
          {hasCrew && (
            <Pressable onPress={() => setCrewOpen(true)} style={styles.action} accessibilityLabel={t('View assigned crew')}>
              <Users size={14} color={bf.ink3} strokeWidth={2.2} /><Text style={styles.actionText}>{t('Crew')}</Text>
            </Pressable>
          )}
          {hasInvoice && (
            <Pressable onPress={() => router.push({ pathname: '/booking/[id]/invoice', params: { id: b.id } })} style={styles.action} accessibilityLabel={t('Download invoice')}>
              <Download size={14} color={bf.ink3} strokeWidth={2.2} /><Text style={styles.actionText}>{t('Invoice')}</Text>
            </Pressable>
          )}
          {upcoming && (
            <Pressable onPress={() => addBookingReminder(b, formatBookingId(b.id)).catch(e => Alert.alert(t('Add reminder'), (e as Error).message))}
              style={styles.action} accessibilityLabel={t('Add to calendar reminder')}>
              <CalendarPlus size={14} color={bf.ink3} strokeWidth={2.2} /><Text style={styles.actionText}>{t('Reminder')}</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* The automatic after-job charge was declined: say so above Pay (web). */}
      {!isCancelled && b.outstanding_amount > 0 && !!b.card_declined && (() => {
        const card = b.card_declined.last4 ? cardLabel({ brand: b.card_declined.brand ?? '', last4: b.card_declined.last4 }) : t('Your card');
        return (
          <View style={styles.declined}>
            <CreditCard size={15} color="#b91c1c" strokeWidth={2.3} style={{ marginTop: 1 }} />
            <Text style={styles.declinedText}>
              {b.card_declined.tries > 1
                ? t('{card} was declined ({n} tries). Please pay now.', { card, n: b.card_declined.tries })
                : t('{card} was declined. Please pay now.', { card })}
            </Text>
          </View>
        );
      })()}
      {!isCancelled && b.outstanding_amount > 0 && (
        <View style={styles.due}>
          <View style={{ flex: 1 }}>
            <Text style={styles.dueLabel}>{t('Amount due')}</Text>
            <Text style={styles.dueAmt}>{money(b.outstanding_amount)}</Text>
          </View>
          <Pressable onPress={doPay} disabled={paying} style={[styles.payBtn, paying && { opacity: 0.6 }]}>
            {paying ? <ActivityIndicator size="small" color={cream} /> : <Zap size={15} color={gold} fill={gold} strokeWidth={2} />}
            <Text style={styles.payText}>{paying ? t('Redirecting…') : t('Pay now')}</Text>
          </Pressable>
        </View>
      )}
      {payMsg && <Text style={styles.small}>{payMsg}</Text>}

      {(photos.length > 0 || !isCancelled) && (
        <View style={styles.divided}>
          {photos.length > 0 && (
            <View style={styles.thumbs}>
              {photos.map(u => (
                <View key={u}>
                  <Pressable onPress={() => setViewing(u)}>
                    <Image source={{ uri: u }} style={styles.thumb} contentFit="cover" />
                  </Pressable>
                  {!isCancelled && (
                    <Pressable onPress={() => removePhoto(u)} disabled={deleting === u} style={styles.thumbX} hitSlop={6}>
                      {deleting === u ? <ActivityIndicator size={10} color={gray[500]} /> : <X size={12} color={gray[500]} strokeWidth={3} />}
                    </Pressable>
                  )}
                </View>
              ))}
            </View>
          )}
          {!isCancelled && (
            <View style={styles.photoActions}>
              {photos.length >= MAX_PHOTOS
                ? <Text style={styles.maxText}>{t('Max {n} photos', { n: MAX_PHOTOS })}</Text>
                : (
                  <Pressable onPress={addPhoto} disabled={uploading} style={[styles.ghostBtn, { flex: 1 }, moveBtn && styles.ghostTight, uploading && { opacity: 0.6 }]}>
                    {uploading ? <ActivityIndicator size={12} color={bf.ink3} /> : <Camera size={15} color={bf.ink3} strokeWidth={2.2} />}
                    <Text style={styles.ghostText} numberOfLines={1}>{uploading ? t('Uploading…') : t('Add photo')}</Text>
                  </Pressable>
                )}
              {moveBtn && (
                <Pressable onPressIn={() => { rescheduleDays(token, b.id).catch(() => {}); }} onPress={() => setMoveOpen(true)} style={[styles.ghostBtn, styles.ghostTight]}>
                  <CalendarClock size={15} color={bf.ink3} strokeWidth={2.2} />
                  <Text style={styles.ghostText}>{t('Reschedule')}</Text>
                </Pressable>
              )}
              {onCancel && (
                <Pressable onPress={() => onCancel(b)} disabled={cancelling} style={[styles.ghostBtn, styles.cancelBtn, moveBtn && styles.ghostTight, cancelling && { opacity: 0.6 }]}>
                  {cancelling ? <ActivityIndicator size={12} color={bf.danger} /> : <X size={15} color={bf.danger} strokeWidth={2.4} />}
                  <Text style={[styles.ghostText, { color: bf.danger }]}>{t('Cancel')}</Text>
                </Pressable>
              )}
            </View>
          )}
          {photoErr && <Text style={[styles.small, { color: bf.danger, marginTop: 6 }]}>{photoErr}</Text>}
        </View>
      )}

      <VanPills b={b} token={token} />

      {(b.team_arrived_at || b.team_started_at || b.team_completed_at) && (
        <View style={styles.timeline}>
          {([
            ['Arrived', b.team_arrived_at, MapPin],
            ['Started', b.team_started_at, Clock],
            ['Completed', b.team_completed_at, CheckCircle2],
          ] as const).filter(([, at]) => !!at).map(([label, at, Icon], i, arr) => (
            <View key={label} style={styles.stamp}>
              <View style={{ alignItems: 'center' }}>
                <View style={[styles.stampDot, label === 'Completed' && { backgroundColor: bf.good }]}>
                  <Icon size={11} color="#fff" strokeWidth={2.6} />
                </View>
                {i < arr.length - 1 && <View style={styles.stampLine} />}
              </View>
              <Text style={styles.stampLabel}>{t(label)}</Text>
              <Text style={styles.stampText}>{fmtTeamStamp(at!, timeFormat)}</Text>
            </View>
          ))}
        </View>
      )}

      {!!b.team_completed_at && !isCancelled && (
        <View style={[styles.reviewBox, { gap: 8 }]}>
          {review ? (
            <>
              <View style={styles.revRow}>
                <Text style={styles.revLabel}>{t('Your rating')}</Text>
                <View style={{ flexDirection: 'row', gap: 2 }}>
                  {[1, 2, 3, 4, 5].map(n => <Star key={n} size={15} strokeWidth={2} color={n <= review.rating ? STAR : gray[300]} fill={n <= review.rating ? STAR : 'none'} />)}
                </View>
              </View>
              <Text style={[styles.small, { color: bf.muted }]}>{t('Thanks for your feedback!')}</Text>
              {!!googleUrl && review.rating >= (googleThreshold ?? 4) && (
                <Pressable onPress={() => openLight(googleUrl)} style={styles.google}>
                  <Star size={14} color={gold} fill={gold} strokeWidth={0} />
                  <Text style={styles.googleText}>{t('Loved it? Share on Google')}</Text>
                  <ExternalLink size={12} color={cream} strokeWidth={2.5} />
                </Pressable>
              )}
              {review.reply_text ? (
                <View style={styles.reply}>
                  <Text style={styles.replyHead}>{t('Response from {name}', { name: tenantName || t('the team') })}</Text>
                  <Text style={styles.replyText}>{review.reply_text}</Text>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <Text style={styles.revLabel}>{t('How was your service?')}</Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {[1, 2, 3, 4, 5].map(n => (
                  <Pressable key={n} onPress={() => setRevRating(n)} hitSlop={4} style={{ padding: 2 }} accessibilityLabel={`${n}`}>
                    <Star size={28} strokeWidth={1.8} color={n <= revRating ? STAR : gray[300]} fill={n <= revRating ? STAR : 'none'} />
                  </Pressable>
                ))}
              </View>
              {revRating > 0 && (
                <>
                  <TextInput value={revText} onChangeText={v => setRevText(v.slice(0, 1000))} multiline
                    placeholder={t('Tell others about your experience (optional)')} placeholderTextColor={gray[400]} style={styles.revInput} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Pressable onPress={sendReview} disabled={revBusy} style={[styles.payBtn, revBusy && { opacity: 0.6 }]}>
                      {revBusy && <ActivityIndicator size={12} color={cream} />}
                      <Text style={styles.payText}>{t('Submit review')}</Text>
                    </Pressable>
                    {revErr && <Text style={[styles.small, { color: bf.danger, flex: 1 }]}>{revErr}</Text>}
                  </View>
                </>
              )}
            </>
          )}
        </View>
      )}

      <CrewModal assignees={b.assignees ?? []} visible={crewOpen} onClose={() => setCrewOpen(false)}
        sub={`${sName(b.service_name)} · ${fmtBookingDate(b.booking_date)}`} />

      {/* Add add-ons / Pay for booking — centred, like the web */}
      {addOpen && <AddonPickerSheet b={b} token={token} onClose={() => setAddOpen(false)} onResult={setPayMsg} />}
      {moveOpen && <RescheduleSheet b={b} token={token} timeFormat={timeFormat} onClose={() => setMoveOpen(false)} onPay={(shown, move) => setMovePay({ shown, move })} />}
      {movePay && <BookingPaySheet b={movePay.shown} move={movePay.move} token={token} onClose={() => setMovePay(null)} onResult={setPayMsg} />}
      {payOpen && <BookingPaySheet b={b} token={token} onClose={() => setPayOpen(false)} onResult={setPayMsg} />}

      {pay.dialog}

      {/* Waiting for HitPay */}
      {/* No "I cancelled the payment" link (easy to tap by mistake): the ✕ in
          the corner, or Back, stops the wait; the server re-checks first. */}
      <Modal visible={pay.waiting} transparent animationType="fade" onRequestClose={pay.cancel}>
        <View style={styles.waitWrap}>
          <View style={styles.waitCard}>
            <Pressable onPress={pay.cancel} hitSlop={12} accessibilityLabel={t('Close')} style={{ position: 'absolute', top: 10, right: 10 }}>
              <X size={18} color={gray[400]} strokeWidth={2.4} />
            </Pressable>
            <ActivityIndicator color={accent} />
            <Text style={{ color: gray[700], textAlign: 'center' }}>{t('Confirming your payment…')}</Text>
          </View>
        </View>
      </Modal>

      {/* Photo viewer */}
      <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
        <View style={styles.viewer}>
          {viewing && <Image source={{ uri: viewing }} style={{ flex: 1, width: '100%' }} contentFit="contain" />}
          <Pressable onPress={() => setViewing(null)} style={[styles.viewerClose, { top: insets.top + 12 }]}><X size={22} color="#fff" /></Pressable>
        </View>
      </Modal>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 20, padding: 14, gap: 12 },
  rowDim: { backgroundColor: bf.raised, opacity: 0.85 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  dateTile: { width: 58, borderRadius: 16, backgroundColor: ink, alignItems: 'center', paddingVertical: 8 },
  dateTileDim: { backgroundColor: bf.hover },
  dateDow: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, color: gold },
  dateDay: { fontSize: 24, fontWeight: '800', color: cream, lineHeight: 28, fontVariant: ['tabular-nums'] },
  dateMon: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, color: 'rgba(245,242,234,0.7)' },
  nameText: { fontSize: 16.5, fontWeight: '800', color: bf.ink, letterSpacing: -0.2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 14, fontWeight: '600', color: bf.ink3 },
  metaDot: { color: bf.muted2 },
  bkId: { fontSize: 12, color: bf.muted2, fontFamily: 'monospace' },
  badges: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  addr: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, backgroundColor: bf.raised, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 9 },
  addrText: { fontSize: 13.5, color: bf.ink3, flex: 1, lineHeight: 19 },
  addons: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  addonPill: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(195,164,111,0.14)', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  addonText: { fontSize: 12.5, fontWeight: '700', color: accentDeep },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1, borderStyle: 'dashed', borderColor: accent, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  addBtnText: { fontSize: 12.5, fontWeight: '700', color: accentDeep },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: bf.hover, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  actionText: { fontSize: 13, fontWeight: '700', color: bf.ink3 },
  declined: { flexDirection: 'row', gap: 8, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  declinedText: { flex: 1, fontSize: 13.5, lineHeight: 19, color: '#991b1b' },
  due: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(234,88,12,0.07)', borderWidth: 1, borderColor: 'rgba(234,88,12,0.18)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  dueLabel: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.6, color: '#c2410c', textTransform: 'uppercase' },
  dueAmt: { fontSize: 19, fontWeight: '800', color: bf.ink, fontVariant: ['tabular-nums'] },
  payBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: ink, borderRadius: 999, paddingHorizontal: 16, height: 38 },
  payText: { fontSize: 14, fontWeight: '700', color: cream },
  small: { fontSize: 12.5, color: bf.muted },
  divided: { paddingTop: 12, borderTopWidth: 1, borderTopColor: bf.line, gap: 10 },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 60, height: 60, borderRadius: 12, borderWidth: 1, borderColor: bf.line },
  thumbX: {
    position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[300],
    alignItems: 'center', justifyContent: 'center',
  },
  photoActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  maxText: { flex: 1, fontSize: 12.5, color: bf.muted2, fontWeight: '600' },
  ghostBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: bf.line, borderRadius: 12, paddingHorizontal: 14, height: 40, backgroundColor: '#fff' },
  ghostTight: { paddingHorizontal: 10, gap: 5 },
  cancelBtn: { borderColor: 'rgba(164,56,31,0.25)', backgroundColor: 'rgba(164,56,31,0.04)' },
  ghostText: { fontSize: 13.5, fontWeight: '700', color: bf.ink3 },
  timeline: { paddingTop: 12, borderTopWidth: 1, borderTopColor: bf.line },
  stamp: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  stampDot: { width: 20, height: 20, borderRadius: 10, backgroundColor: accentDeep, alignItems: 'center', justifyContent: 'center' },
  stampLine: { width: 2, height: 12, backgroundColor: bf.line, marginVertical: 2 },
  stampLabel: { fontSize: 13.5, fontWeight: '700', color: bf.ink, width: 78, lineHeight: 20 },
  stampText: { fontSize: 13, color: bf.muted, flex: 1, lineHeight: 20 },
  reviewBox: { backgroundColor: bf.raised, borderRadius: 14, borderWidth: 1, borderColor: bf.line, padding: 12 },
  revLabel: { fontSize: 14.5, fontWeight: '800', color: bf.ink },
  revRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  revInput: { borderWidth: 1, borderColor: bf.line, backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, minHeight: 64, textAlignVertical: 'top', color: bf.ink },
  google: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: ink, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  googleText: { fontSize: 13.5, fontWeight: '700', color: cream },
  reply: { paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: accent },
  replyHead: { fontSize: 12, fontWeight: '700', color: accentDeep, marginBottom: 2 },
  replyText: { fontSize: 14, color: bf.ink3, lineHeight: 20 },
  waitWrap: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center', padding: 32 },
  waitCard: { backgroundColor: '#fff', borderRadius: 16, padding: 20, gap: 12, alignItems: 'center', alignSelf: 'stretch' },
  viewer: { flex: 1, backgroundColor: '#000' },
  viewerClose: { position: 'absolute', right: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
});
