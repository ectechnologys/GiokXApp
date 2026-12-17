// Web ServiceStep (service cards + "Add extras" pill) and the time column of
// DateTimeStep (.bf-time-panel: times, "Your team" pills), plus the closed /
// suspended panels.
import { Calendar, Check, Clock, CreditCard, Plus, TriangleAlert } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { durationLabel, type ServiceRow } from '@/lib/booking';
import { fmtBookingTime, useT } from '@/lib/i18n';
import { GOLD_TEXT, GOLD_TEXT_LIGHT, goldGlassLight } from '@/components/GoldFill';
import { accent, bf } from '@/lib/theme';

import { fmtDayShort, Kicker, mono, pressedLine, rm, StepHead } from './atoms';

export interface ServiceCard {
  svc: ServiceRow;
  /** Lowest price (member + peak for the picked date), null = none set. */
  from: number | null;
  disabled: boolean;
}

export function ServiceStep({ cards, value, onChange, isMember, addonCount, pickedCount, onOpenAddons, checking }: {
  cards: ServiceCard[];
  /** The picked date's availability isn't in yet: wait instead of showing
   *  every service open and then greying the full ones. */
  checking?: boolean;
  value: string | null;
  onChange: (svc: ServiceRow) => void;
  isMember: boolean;
  addonCount: number;
  pickedCount: number;
  onOpenAddons: () => void;
}) {
  const { t, name: sName, desc: sDesc } = useT();
  return (
    <View>
      <StepHead title={t('Choose your service')} sub={t("Pick the one that fits — you'll pick a time next.")} />
      {checking ? (
        <View style={st.checking}><ActivityIndicator color={bf.muted} /></View>
      ) : cards.length === 0 ? (
        <Text style={st.empty}>{t('No services published yet. Check back soon.')}</Text>
      ) : (
        <View style={{ gap: 6 }}>
          {cards.map(({ svc, from, disabled }) => {
            const active = value === svc.id;
            const color = (svc as ServiceRow & { calendar_color?: string | null }).calendar_color || accent;
            return (
              <Pressable key={svc.id} disabled={disabled} onPress={() => onChange(svc)}
                style={({ pressed }) => [st.svc, pressed && !active && st.svcPressed, active && st.svcActive, disabled && st.svcDisabled]}>
                <View style={st.mark}>
                  {active ? <Check size={14} color={GOLD_TEXT} strokeWidth={3} /> : <View style={[st.markDot, { backgroundColor: color }]} />}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={st.row}>
                    <Text style={[st.name, active && { color: '#f5f2ea' }]} numberOfLines={1}>{sName(svc.name, (svc as { name_zh?: string | null }).name_zh)}</Text>
                    {from !== null && (
                      <Text style={[st.priceVal, active && { color: GOLD_TEXT }]}>
                        <Text style={[st.priceSmall, active && st.onMuted]}>{t('From')} </Text>{rm(from)}
                      </Text>
                    )}
                  </View>
                  <View style={st.row}>
                    <View style={st.meta}>
                      <Clock size={11} color={active ? '#b9b3a3' : bf.muted} style={{ marginTop: 3 }} />
                      <Text style={[st.metaText, active && st.onMuted]} numberOfLines={active ? undefined : 1}>
                        {[durationLabel(svc), sDesc(svc.description, (svc as { description_zh?: string | null }).description_zh)?.replace(/\s*\n\s*/g, ' · ')].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    {from !== null && isMember && <Text style={[st.member, active && { color: GOLD_TEXT }]}>{t('Member')}</Text>}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {value && addonCount > 0 && (
        <View style={st.extrasRow}>
          <View style={{ gap: 3 }}>
            <Kicker>{t('Optional')}</Kicker>
            <Text style={st.extrasT}>{t('Extras for this booking')}</Text>
          </View>
          <Pressable onPress={onOpenAddons} style={({ pressed }) => [st.extrasBtn, pressed && { opacity: 0.85 }]}>
            {pickedCount > 0 ? (
              <>
                <View style={st.extrasDot} />
                <Text style={st.extrasBtnText}>
                  {pickedCount === 1 ? t('{n} extra added', { n: pickedCount }) : t('{n} extras added', { n: pickedCount })}
                </Text>
              </>
            ) : (
              <>
                <View style={st.extrasPlus}><Plus size={13} color={GOLD_TEXT_LIGHT} strokeWidth={2.6} /></View>
                <Text style={st.extrasBtnText}>{t('Add extras')}</Text>
              </>
            )}
            <View style={st.badge}><Text style={st.badgeText}>{addonCount}</Text></View>
          </Pressable>
        </View>
      )}
    </View>
  );
}

export interface TimeRow { time: string; price: number | null; blocked: boolean }

/** Multi-date checkout state for the time column (web DateTimeStep `multi`). */
export interface TimesMulti {
  /** How many dates are ticked. */
  count: number;
  /** The date being configured now (null = every date has its visit). */
  working: string | null;
  /** 1-based position of `working` among the ticked dates. */
  index: number;
  /** Saves the held visit — only while a time is held for the team picker. */
  onSave?: () => void;
}

export function TimesPanel({ date, rows, timeFormat, time, onTime, maids, maidId, onMaid, emptyHint, multi, checking }: {
  date: string | null;
  /** The day's availability isn't in yet (wait, don't flip). */
  checking?: boolean;
  /** null = no service yet (date-first, nothing to list). */
  rows: TimeRow[] | null;
  timeFormat: '12h' | '24h';
  time: string | null;
  onTime: (t: string) => void;
  maids: { id: string; label: string }[];
  maidId: string | null;
  onMaid: (id: string | null) => void;
  emptyHint?: boolean;
  multi?: TimesMulti;
}) {
  const { t } = useT();
  const kicker = multi
    ? (multi.count === 0 ? t('Pick your dates first') : multi.working ? t('Times') : t('All set'))
    : (date ? t('Times') : t('Pick a date first'));
  return (
    <View style={st.panel}>
      <Kicker style={{ marginBottom: 8 }}>{kicker}</Kicker>
      {multi ? (
        multi.working ? (
          <Text style={st.panelDate}>
            {fmtDayShort(multi.working)}
            <Text style={st.progress}>{`  ${t('· visit {i} of {n}', { i: multi.index, n: multi.count })}`}</Text>
          </Text>
        ) : null
      ) : date && <Text style={st.panelDate}>{fmtDayShort(date)}</Text>}
      {multi && multi.count === 0 ? (
        <View style={st.timeEmpty}><Text style={st.timeEmptyText}>{t('Tick the dates you want on the calendar — then pick a time for each.')}</Text></View>
      ) : multi && !multi.working ? (
        <View style={st.timeEmpty}><Text style={st.timeEmptyText}>{t('Every date has a time — review the list below, or tick another date.')}</Text></View>
      ) : !date ? (
        emptyHint ? <View style={st.timeEmpty}><Text style={st.timeEmptyText}>{t("Time slots appear once you've picked a date.")}</Text></View> : null
      ) : checking && (rows ?? []).length > 0 ? (
        <View style={st.checking}><ActivityIndicator color={bf.muted} /></View>
      ) : (
        <View style={st.timeGrid}>
          {(rows ?? []).map(r => {
            const on = time === r.time && !r.blocked;
            return (
              <Pressable key={r.time} disabled={r.blocked} onPress={() => onTime(r.time)}
                style={({ pressed }) => [st.time, pressed && !on && st.timePressed, on && st.timeOn, r.blocked && st.timeOff]}>
                <Text style={[st.timeText, on && { color: GOLD_TEXT }, r.blocked && st.strike]}>{fmtBookingTime(r.time, timeFormat)}</Text>
                {r.price != null && r.price > 0 && (
                  <Text style={[st.timePrice, on && { color: 'rgba(241,216,146,0.75)' }, r.blocked && st.strike]}>{rm(r.price)}</Text>
                )}
              </Pressable>
            );
          })}
        </View>
      )}
      {date && time && maids.length > 0 && (
        <View style={st.maids}>
          <Kicker style={{ marginBottom: 8 }}>{t('Your team')}</Kicker>
          <View style={st.maidList}>
            {[{ id: null as string | null, label: t('Any available') }, ...maids].map(m => {
              const on = m.id === null ? !maidId : maidId === m.id;
              return (
                <Pressable key={m.id ?? 'any'} onPress={() => onMaid(m.id === null ? null : maidId === m.id ? null : m.id)}
                  style={[st.maid, on && st.maidOn]}>
                  <Text style={[st.maidText, on && { color: GOLD_TEXT }]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={st.maidNote}>
            {t("Free to choose — we'll hold them for this visit. Where a job takes two people, the one you pick is the one we promise. If they become unavailable before you finish, we'll say so.")}
          </Text>
          {/* A series saves one visit at a time (web .bf-maids-save). */}
          {multi?.onSave && (
            <Pressable onPress={multi.onSave} style={({ pressed }) => [st.save, pressed && { opacity: 0.88 }]}>
              <Text style={st.saveText}>{t('Save this visit')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** Kill switch (web step 1 when config.bookingsPaused). */
export function ClosedStep({ tenantName }: { tenantName: string }) {
  const { t } = useT();
  return (
    <View>
      <StepHead title={t('Not taking bookings right now')} sub={t('{name} has paused online booking for the moment.', { name: tenantName })} />
      <View style={st.closed}>
        <Text style={st.closedT}>{t('Please check back soon')}</Text>
        <Text style={st.closedP}>{t("Nothing you've booked before is affected. If you need something urgently, get in touch with us directly.")}</Text>
      </View>
    </View>
  );
}

export function SuspendedNote() {
  const { t } = useT();
  return (
    <View style={st.susp}>
      <Text style={[st.suspText, { fontWeight: '700', marginBottom: 2 }]}>{t('Bookings are unavailable on this account')}</Text>
      <Text style={st.suspText}>{t("Please contact us and we'll help sort it out.")}</Text>
    </View>
  );
}

/** A restricted account (Settings → Restricted Period), at the top of
 *  booking: until when, the admin's Notice Message, and what it changes. */
export function RestrictedNote({ until, message, days, payNow }: { until: string | null; message: string | null; days: number; payNow: boolean }) {
  const { t } = useT();
  const amber = '#b7791f';
  return (
    <View style={st.rNote} accessibilityRole="summary">
      <TriangleAlert size={18} color={amber} strokeWidth={2.2} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={st.rTitle}>{until ? t('Your account is restricted until {d}', { d: until }) : t('Your account is restricted')}</Text>
        <Text style={st.rMsg}>{message || t('Your account is currently restricted. Please contact support for more information.')}</Text>
        {days > 0 && (
          <View style={st.rLine}><Calendar size={14} color={amber} strokeWidth={2.2} /><Text style={st.rLineText}>{t('You can book up to {n} days ahead', { n: days })}</Text></View>
        )}
        {payNow && (
          <View style={st.rLine}><CreditCard size={14} color={amber} strokeWidth={2.2} /><Text style={st.rLineText}>{t('Payment is required when you book')}</Text></View>
        )}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  rNote: { flexDirection: 'row', gap: 10, backgroundColor: '#fdf3e1', borderWidth: 1, borderColor: '#f0d9a8', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 16 },
  rTitle: { fontSize: 15, fontWeight: '700', color: '#7a4a0c' },
  rMsg: { fontSize: 13.5, color: '#8a5a1c', lineHeight: 19, marginTop: 3, marginBottom: 6 },
  rLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  rLineText: { fontSize: 13, color: '#8a5a1c', flexShrink: 1 },
  checking: { paddingVertical: 28, alignItems: 'center', justifyContent: 'center' },
  empty: { fontSize: 16, color: '#9ca3af', fontStyle: 'italic', marginTop: 32 },
  svc: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 14 },
  svcPressed: { borderColor: pressedLine, backgroundColor: bf.hover },
  svcActive: { borderColor: bf.ink, backgroundColor: bf.ink },
  svcDisabled: { opacity: 0.45, backgroundColor: bf.raised },
  mark: { width: 16, height: 20, alignItems: 'center', justifyContent: 'center' },
  markDot: { width: 10, height: 10, borderRadius: 3 },
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 },
  onMuted: { color: '#b9b3a3' },
  name: { flexShrink: 1, fontSize: 15, fontWeight: '700', lineHeight: 20, color: bf.ink },
  meta: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 4, marginTop: 2 },
  metaText: { flex: 1, fontSize: 12.5, color: bf.muted, lineHeight: 17 },
  priceSmall: { fontSize: 11, fontWeight: '500', color: bf.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  priceVal: { fontSize: 15, fontWeight: '800', color: bf.ink },
  member: { fontSize: 12, fontWeight: '600', color: accent },

  extrasRow: { marginTop: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14 },
  extrasT: { fontSize: 14.5, color: bf.ink, fontWeight: '600' },
  extrasBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 12, paddingVertical: 8, paddingLeft: 10, paddingRight: 8, ...goldGlassLight },
  extrasBtnText: { color: GOLD_TEXT_LIGHT, fontSize: 13.5, fontWeight: '700' },
  extrasPlus: { alignItems: 'center', justifyContent: 'center' },
  extrasDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#c3a46f' },
  badge: { paddingVertical: 1, paddingHorizontal: 7, borderRadius: 999, backgroundColor: 'rgba(195,164,111,0.2)' },
  badgeText: { fontFamily: mono, fontSize: 12, fontWeight: '700', color: GOLD_TEXT_LIGHT },

  panel: { marginTop: 4 },
  panelDate: { fontSize: 17, fontWeight: '700', color: bf.ink, marginBottom: 12 },
  timeGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  time: { width: '48.6%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 12, borderWidth: 1, borderColor: bf.line, borderRadius: 14, backgroundColor: '#fff' },
  timePressed: { borderColor: pressedLine, backgroundColor: bf.hover },
  timeOn: { backgroundColor: bf.ink, borderColor: bf.ink },
  timeOff: { backgroundColor: bf.raised },
  timeText: { fontSize: 14.5, fontWeight: '600', color: bf.ink },
  timePrice: { fontSize: 12.5, fontWeight: '500', color: bf.muted },
  strike: { color: bf.muted2, textDecorationLine: 'line-through' },
  timeEmpty: { paddingVertical: 28, paddingHorizontal: 20, backgroundColor: '#fff', borderWidth: 1, borderStyle: 'dashed', borderColor: bf.line, borderRadius: 18 },
  timeEmptyText: { textAlign: 'center', color: bf.muted, fontSize: 14, lineHeight: 21 },
  maids: { marginTop: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 18, padding: 14 },
  maidList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  maid: { paddingVertical: 8, paddingHorizontal: 13, borderWidth: 1, borderColor: bf.line, borderRadius: 999, backgroundColor: '#fff' },
  maidOn: { backgroundColor: bf.ink, borderColor: bf.ink },
  maidText: { fontSize: 14, fontWeight: '600', color: bf.ink },
  save: { marginTop: 12, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 14, backgroundColor: bf.ink, alignItems: 'center' },
  saveText: { color: GOLD_TEXT, fontSize: 14.5, fontWeight: '700' },
  progress: { fontSize: 12.5, fontWeight: '600', color: accent },
  maidNote: { marginTop: 8, fontSize: 13, lineHeight: 19, color: bf.muted },

  closed: { gap: 6, marginTop: 18, paddingVertical: 26, paddingHorizontal: 24, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, alignItems: 'center' },
  closedT: { fontSize: 16.5, fontWeight: '600', color: bf.ink, textAlign: 'center' },
  closedP: { fontSize: 14, lineHeight: 21, color: bf.muted, textAlign: 'center' },
  susp: { borderWidth: 1, borderColor: '#fecaca', backgroundColor: 'rgba(164,56,31,0.08)', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, marginBottom: 14 },
  suspText: { color: '#991b1b', fontSize: 14.5, lineHeight: 21 },
});
