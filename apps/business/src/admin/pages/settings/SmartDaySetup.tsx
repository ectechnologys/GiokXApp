// Smart day setup (web components/SmartDaySetup): how the tenant's service
// times fit their teams' days, a one-tap "Set up my day" to the standard
// times, and the how-it-works guide. Shown under Settings → Working Hours.
// All the reasoning lives in web/daySetup.ts; this file only presents it.
import { Ban, BookOpen, CalendarCheck, ChevronDown, CircleCheck, Moon, TriangleAlert, WandSparkles } from 'lucide-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { Select } from '../../form';
import { blue, gray } from '../../ui';
import { useServices, useSettings, useWorkingHours } from '../../web/data';
import {
  BUFFER, checkSetup, DAY_LENGTH, daysLabel, GRID, hourLabel, planStandardDay, readWindows, slotLabel,
  type SetupReport, type TimeCheck,
} from '../../web/daySetup';
import { useApplyDayPlan } from '../../web/settingsDayPlan';
import { useUpdateWorkingHours } from '../../web/settingsData';
import { Button, Checkbox, Modal } from './common';

const STATUS = {
  fits:    { label: 'Fits a full day', bg: '#ecfdf5', fg: '#047857', bd: '#d1fae5', Icon: CircleCheck },
  evening: { label: 'Evening extra',   bg: '#eef2ff', fg: '#4338ca', bd: '#e0e7ff', Icon: Moon },
  odd:     { label: "Doesn't fit",     bg: '#fffbeb', fg: '#92400e', bd: '#fde68a', Icon: TriangleAlert },
  outside: { label: 'Outside hours',   bg: gray[100], fg: gray[500], bd: gray[200], Icon: Ban },
} as const;

const T = { fontSize: 12, color: gray[600], lineHeight: 17 } as const;
const B = { fontWeight: '600' } as const;

export function SmartDaySetup({ tenantId }: { tenantId: string }) {
  const { data: services = [] } = useServices(tenantId);
  const { data: hours = [] } = useWorkingHours(tenantId);
  const report = useMemo(() => checkSetup(services as any, hours as any), [services, hours]);
  const [showAll, setShowAll] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [planning, setPlanning] = useState(false);
  const total = report.times.length;
  const issues = report.times.filter(t => t.status === 'odd' || t.status === 'outside');
  const start = report.shape[1]?.start ?? report.shape[2]?.start ?? 9;

  return (
    <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 20, marginBottom: 16 }}>
      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <CalendarCheck size={20} color="#3b82f6" strokeWidth={2} />
          <Text style={{ fontWeight: '700', fontSize: 16, color: gray[900] }}>Smart day setup</Text>
        </View>
        <Text style={{ fontSize: 12, color: gray[500], lineHeight: 17 }}>How your service times fit your teams' days. Each team's bookings are packed into one full day with no empty hours.</Text>
      </View>

      {total === 0 ? (
        <Text style={{ fontSize: 14, color: gray[500], marginTop: 16 }}>Add times to your 1-maid or 2-maid services to see how they fit.</Text>
      ) : (
        <View style={{ marginTop: 16, gap: 12 }}>
          {issues.length === 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#ecfdf5', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
              <CircleCheck size={16} color="#047857" strokeWidth={2} />
              <Text style={{ fontSize: 14, color: '#047857', flexShrink: 1 }}>All {total} times fit your teams' days.</Text>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fffbeb', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
              <TriangleAlert size={16} color="#92400e" strokeWidth={2} />
              <Text style={{ fontSize: 14, color: '#92400e', flexShrink: 1 }}>{issues.length} of {total} times need attention.</Text>
            </View>
          )}

          <DayShapeLine report={report} />

          {report.hoursIssues.map(n => (
            <Text key={n} style={{ fontSize: 12, borderRadius: 8, borderWidth: 1, borderColor: '#fde68a', backgroundColor: '#fffbeb', color: '#92400e', paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' }}>{n}</Text>
          ))}

          {issues.map(t => <IssueRow key={`${t.slot.p}-${t.slot.d}-${t.slot.t}`} t={t} />)}

          {report.dayNotes.map(n => (
            <Text key={n} style={{ fontSize: 12, color: gray[600], backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' }}>{n}</Text>
          ))}

          <Pressable onPress={() => setShowAll(v => !v)} hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}>
            <ChevronDown size={14} color={blue} strokeWidth={2.5} style={{ transform: [{ rotate: showAll ? '180deg' : '0deg' }] }} />
            <Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>{showAll ? 'Hide all times' : 'Show all times'}</Text>
          </Pressable>
          {showAll && <AllTimes report={report} />}

          {report.notes.map(n => <Text key={n} style={{ fontSize: 12, color: gray[400] }}>{n}</Text>)}
        </View>
      )}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[50] }}>
        <Button variant="primary" size="sm" icon={WandSparkles} onPress={() => setPlanning(true)} disabled={!services.length}>Set up my day</Button>
        <Button variant="secondary" size="sm" icon={BookOpen} onPress={() => setShowGuide(v => !v)}>{showGuide ? 'Hide guide' : 'How it works'}</Button>
      </View>

      {showGuide && <Guide start={start} />}
      {planning && <SetUpMyDay tenantId={tenantId} defaultStart={start} onClose={() => setPlanning(false)} />}
    </View>
  );
}

function DayShapeLine({ report }: { report: SetupReport }) {
  const s1 = report.shape[1], s2 = report.shape[2];
  const same = s1 && s2 && s1.start === s2.start && s1.fullEnd === s2.fullEnd;
  const one = (label: string, s: NonNullable<typeof s1>) =>
    `${label}full day ${hourLabel(s.start)}–${hourLabel(s.fullEnd)}${s.lastEnd > s.fullEnd ? `, evening jobs from ${hourLabel(s.eveningFrom)}` : ''}`;
  const parts: string[] = [];
  if (same) parts.push(one('', { ...s1!, lastEnd: Math.max(s1!.lastEnd, s2!.lastEnd) }));
  else {
    if (s1) parts.push(one('1 maid: ', s1));
    if (s2) parts.push(one('2 maid: ', s2));
  }
  return (
    <View style={{ gap: 4 }}>
      {parts.map(p => <Text key={p} style={T}>{p.charAt(0).toUpperCase() + p.slice(1)}.</Text>)}
      {s1 && (
        <Text style={T}>
          {report.lock
            ? 'Short 1-maid jobs (2hr, 3hr) run as one team\'s fixed timetable, because all their maxes are 1.'
            : 'Short 1-maid jobs (2hr, 3hr) are arranged team by team, because a max is above 1.'}
        </Text>
      )}
    </View>
  );
}

function IssueRow({ t }: { t: TimeCheck }) {
  const st = STATUS[t.status];
  return (
    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: st.bd, backgroundColor: st.bg, paddingHorizontal: 12, paddingVertical: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <st.Icon size={16} color={st.fg} strokeWidth={2} />
        <Text style={{ fontSize: 14, fontWeight: '500', color: st.fg, flexShrink: 1 }}>{slotLabel(t.slot)} · {st.label}</Text>
      </View>
      {!!t.why && <Text style={{ fontSize: 12, marginTop: 4, color: st.fg }}>{t.why}</Text>}
      {t.status === 'odd' && (
        <Text style={{ fontSize: 12, marginTop: 4, color: st.fg }}>
          While you sell it, smart packing is off for the day: teams are booked first come, first served and can be left with empty hours. <Text style={B}>{t.fix}</Text>
        </Text>
      )}
    </View>
  );
}

function Chip({ st, children, small, tip }: { st: typeof STATUS[keyof typeof STATUS]; children: ReactNode; small?: boolean; tip?: string }) {
  // The web's title tooltip shows on press.
  return (
    <Pressable disabled={!tip} onPress={() => { if (tip) void tell(tip); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: st.bd, backgroundColor: st.bg, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
      <st.Icon size={12} color={st.fg} strokeWidth={2} />
      <Text style={{ fontSize: small ? 11 : 12, color: st.fg }}>{children}</Text>
    </Pressable>
  );
}

function AllTimes({ report }: { report: SetupReport }) {
  const groups = new Map<string, TimeCheck[]>();
  for (const t of report.times) {
    const k = `${t.slot.p} maid ${t.slot.d}hr`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  return (
    <View style={{ gap: 8 }}>
      {[...groups].map(([k, list]) => (
        <View key={k} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <Text style={{ width: 96, fontSize: 12, fontWeight: '500', color: gray[700] }}>{k}</Text>
          {list.map(t => (
            <Chip key={t.slot.t} st={STATUS[t.status]} tip={STATUS[t.status].label + (t.days?.length ? ` · hidden on ${daysLabel(t.days)}` : '')}>
              {hourLabel(t.slot.t)}
              {t.days?.length ? <Text style={{ opacity: 0.7 }}> · not {daysLabel(t.days)}</Text> : null}
            </Chip>
          ))}
        </View>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 4 }}>
        {(Object.keys(STATUS) as Array<keyof typeof STATUS>).map(k => <Chip key={k} st={STATUS[k]} small>{STATUS[k].label}</Chip>)}
      </View>
    </View>
  );
}

// ─── Set up my day ──────────────────────────────────────────────────────────
function SetUpMyDay({ tenantId, defaultStart, onClose }: { tenantId: string; defaultStart: number; onClose: () => void }) {
  const { data: services = [] } = useServices(tenantId);
  const { data: hours = [] } = useWorkingHours(tenantId);
  const { data: settings } = useSettings(tenantId);
  const cur = settings?.currency ?? 'RM';
  const apply = useApplyDayPlan();
  const saveHours = useUpdateWorkingHours();
  const [start, setStart] = useState(Math.min(11, Math.max(7, defaultStart)));
  const [setHours, setSetHours] = useState(true);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const plan = useMemo(() => planStandardDay(services as any, start), [services, start]);
  const hhmm = (h: number) => `${String(h).padStart(2, '0')}:00`;
  // Only the days on the usual hours move: a day the tenant deliberately
  // keeps different (a short Saturday) keeps its own hours.
  const usual = readWindows(hours as any)[0];
  const onUsual = hours.filter(h => h.is_active && usual && usual.days.includes(h.day_of_week));
  const otherDays = readWindows(hours as any).slice(1).flatMap(w => w.days);
  const hourChanges = onUsual.filter(h => h.start_time.slice(0, 5) !== hhmm(start) || h.end_time.slice(0, 5) !== hhmm(plan.dayEnd));
  const nothing = plan.changes === 0 && (!setHours || hourChanges.length === 0);
  const busy = apply.isPending || saveHours.isPending;
  const fmtRow = (time: string, mins: number) => `${hourLabel(parseInt(time.slice(0, 2), 10))}${time.slice(3, 5) !== '00' ? ` (${time.slice(0, 5)})` : ''} · ${mins / 60}hr`;

  const run = async () => {
    setErr(null);
    try {
      await apply.mutateAsync({
        tenantId,
        services: plan.services.filter(s => s.add.length || s.remove.length).map(s => ({
          serviceId: s.service.id,
          add: s.add.map(a => ({ ...a, member_price: a.member_price ?? 0 })),
          removeIds: s.remove.map(r => r.id),
        })),
      });
      if (setHours && hourChanges.length) {
        await saveHours.mutateAsync({
          tenantId,
          hours: hours.map(h => onUsual.includes(h)
            ? { day_of_week: h.day_of_week, is_active: true, start_time: hhmm(start), end_time: hhmm(plan.dayEnd) }
            : { day_of_week: h.day_of_week, is_active: h.is_active, start_time: h.start_time, end_time: h.end_time }),
        });
      }
      setDone(true);
    } catch (e: any) {
      setErr(e?.message ?? 'Could not save the changes');
    }
  };

  return (
    <Modal title="Set up my day" icon={WandSparkles} onClose={onClose} wide
      footer={done ? (
        <Button variant="primary" onPress={onClose} style={{ flex: 1 }}>Done</Button>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, flex: 1 }}>
          <Button variant="secondary" onPress={onClose} style={{ flex: 1 }}>Cancel</Button>
          <Button variant="primary" onPress={run} loading={busy} disabled={nothing} style={{ flex: 1 }}>Apply changes</Button>
        </View>
      )}>
      {done ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#ecfdf5', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 12 }}>
          <CircleCheck size={16} color="#047857" strokeWidth={2} />
          <Text style={{ fontSize: 14, color: '#047857', flexShrink: 1 }}>
            Your times now follow the standard {hourLabel(start)}–{hourLabel(start + DAY_LENGTH)} day. New bookings use them straight away.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 16 }}>
          <Text style={{ fontSize: 14, color: gray[600], lineHeight: 20 }}>
            Moves every service time you sell onto the standard day, so every team's day can be full.
            Prices and maxes come along with each time. Only the durations you already sell are set; nothing new is added.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Day starts at</Text>
            <Select compact title="DAY STARTS AT" value={String(start)} onChange={v => setStart(Number(v))}
              options={[7, 8, 9, 10, 11].map(h => ({ value: String(h), label: hourLabel(h) }))} />
            <Text style={{ fontSize: 14, color: gray[500] }}>full day {hourLabel(start)}–{hourLabel(start + DAY_LENGTH)}</Text>
          </View>
          <Pressable onPress={() => setSetHours(v => !v)} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
            <View style={{ marginTop: 2 }}><Checkbox checked={setHours} onChange={setSetHours} size={16} /></View>
            <Text style={{ fontSize: 14, color: gray[800], flex: 1, lineHeight: 20 }}>
              Also set working hours to <Text style={{ fontWeight: '500' }}>{hourLabel(start)}–{hourLabel(plan.dayEnd)}</Text>
              {usual ? <> on {daysLabel(usual.days)}</> : null}
              {hourChanges.length ? <Text style={{ color: gray[500] }}> ({hourChanges.length} day{hourChanges.length === 1 ? '' : 's'} change)</Text> : <Text style={{ color: gray[500] }}> (already set)</Text>}.
              {otherDays.length ? <> {daysLabel(otherDays)} keep{otherDays.length === 1 ? 's' : ''} {otherDays.length === 1 ? 'its' : 'their'} own hours.</> : null} Days you have switched off stay off.
            </Text>
          </Pressable>

          <View style={{ gap: 12 }}>
            {plan.services.map(s => (
              <View key={s.service.id} style={{ borderWidth: 1, borderColor: gray[100], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{s.service.name}</Text>
                {!s.add.length && !s.remove.length ? (
                  <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>Already on the standard day.</Text>
                ) : (
                  <View style={{ marginTop: 4, gap: 2 }}>
                    {s.add.map(a => (
                      <Text key={'a' + a.available_time + a.duration_minutes} style={{ fontSize: 12, color: '#047857' }}>
                        + {fmtRow(a.available_time, a.duration_minutes)} · {cur}{Number(a.price ?? 0).toFixed(2)} · max {a.max_bookings}
                      </Text>
                    ))}
                    {s.remove.map(r => (
                      <Text key={'r' + r.id} style={{ fontSize: 12, color: '#dc2626', textDecorationLine: 'line-through' }}>
                        − {fmtRow(r.available_time, r.duration_minutes)}
                      </Text>
                    ))}
                    {s.keep.length > 0 && <Text style={{ fontSize: 12, color: gray[500] }}>{s.keep.length} time{s.keep.length === 1 ? '' : 's'} unchanged</Text>}
                  </View>
                )}
                {s.untouched.length > 0 && (
                  <Text style={{ fontSize: 12, color: gray[400], marginTop: 4 }}>
                    Left as they are (not a standard duration): {s.untouched.map(r => fmtRow(r.available_time, r.duration_minutes)).join(', ')}
                  </Text>
                )}
              </View>
            ))}
          </View>
          {nothing && <Text style={{ fontSize: 14, color: '#047857' }}>Everything already matches the standard day.</Text>}
          <Text style={{ fontSize: 12, color: gray[500] }}>Bookings already made keep their times. Only new bookings use the new ones.</Text>
          {err && <Text style={{ fontSize: 14, color: '#dc2626' }}>{err}</Text>}
        </View>
      )}
    </Modal>
  );
}

// ─── The guide ──────────────────────────────────────────────────────────────
function Guide({ start }: { start: number }) {
  const rows = Object.entries(GRID).map(([d, offs]) => [`${d} hr`, (offs as number[]).map(o => hourLabel(start + o)).join(', ')]);
  const P = { fontSize: 14, color: gray[700], lineHeight: 20 } as const;
  const M = { fontWeight: '500' } as const;
  const Li = ({ n, children }: { n: number; children: ReactNode }) => (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <Text style={[P, { width: 18 }]}>{n}.</Text>
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
  return (
    <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100], gap: 12 }}>
      <Text style={P}>
        <Text style={B}>How it works.</Text> The system fits each team's bookings into one
        <Text style={B}> full day with no empty hours</Text>. Every job has a {BUFFER}-hour travel buffer after it.
        Set your times by the rules below and the system arranges your teams on its own.
      </Text>
      <View style={{ gap: 8 }}>
        <Li n={1}><Text style={P}><Text style={M}>Choose your start time.</Text> Your full day is the start plus {DAY_LENGTH} hours: 9am–6pm, or 8am–5pm with an 8am start.</Text></Li>
        <Li n={2}>
          <Text style={P}>
            <Text style={M}>Set your service times.</Text> Use exactly these (shown for a {hourLabel(start)} start;
            for another start, shift them all by the same amount). The same for 1 maid and 2 maid. You can leave out services you
            don't sell, but don't add other times.
          </Text>
          <View style={{ marginTop: 8, borderWidth: 1, borderColor: gray[100], borderRadius: 8, overflow: 'hidden', alignSelf: 'flex-start', maxWidth: '100%' }}>
            {rows.map(([d, ts], i) => (
              <View key={d} style={{ flexDirection: 'row', borderTopWidth: i ? 1 : 0, borderTopColor: gray[50] }}>
                <Text style={{ fontSize: 12, fontWeight: '500', backgroundColor: gray[50], paddingHorizontal: 12, paddingVertical: 4, width: 64, color: gray[700] }}>{d}</Text>
                <Text style={{ fontSize: 12, paddingHorizontal: 12, paddingVertical: 4, flexShrink: 1, color: gray[700] }}>{ts}</Text>
              </View>
            ))}
          </View>
        </Li>
        <Li n={3}><Text style={P}><Text style={M}>Evening job (optional).</Text> Start it at least 1 hour after the full day ends: from {hourLabel(start + DAY_LENGTH + BUFFER)} with a {hourLabel(start)} start.</Text></Li>
        <Li n={4}><Text style={P}><Text style={M}>Working hours.</Text> From your start time to when your last job ends:{` ${hourLabel(start)}–${hourLabel(start + DAY_LENGTH)}`} without an evening job, or {hourLabel(start)}–{hourLabel(start + DAY_LENGTH + BUFFER + 2)} with a 2hr job at {hourLabel(start + DAY_LENGTH + BUFFER)}.</Text></Li>
        <Li n={5}><Text style={P}><Text style={M}>Max bookings</Text> is how many teams can take that time at once. All 1-maid 2hr and 3hr times at 1: those short jobs go to one team's fixed timetable. Any of them above 1: each team is arranged on its own.</Text></Li>
        <Li n={6}><Text style={P}><Text style={M}>Check it.</Text> Every time above should show <Text style={{ color: '#047857' }}>Fits a full day</Text> or <Text style={{ color: '#4338ca' }}>Evening extra</Text>.</Text></Li>
      </View>
      <View style={{ backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: '500', color: gray[700] }}>Common mistakes</Text>
        <Text style={T}>A time not in the table (for example 3hr at 5pm) can't fill a full day. While you sell it, smart packing is off and teams can be left with empty hours.</Text>
        <Text style={T}>Working hours shorter than your services hide the long jobs.</Text>
        <Text style={T}>An evening job starting right when the full day ends has no buffer.</Text>
      </View>
    </View>
  );
}
