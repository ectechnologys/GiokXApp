// The web's admin coverage line (components/CoverageNote.tsx): a warning under
// a booking's address when its pin is outside the drawn coverage zones, and
// the "Outside coverage area" question before saving one.
import type { QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Alert, Text, View } from 'react-native';
import { coverageConfigQuery, judgeCoverage, pinKey, useCoverageConfig, type CoverageVerdict, type LatLng } from './web/coverage';

export function AdminCoverageNote({ tenantId, coords, serviceIds, serviceName }: {
  tenantId: string | null | undefined
  coords: LatLng | null | undefined
  serviceIds?: Array<string | null | undefined>
  serviceName?: (id: string) => string
}) {
  const { data: cfg } = useCoverageConfig(tenantId);
  const key = (serviceIds ?? []).join(',');
  const v = useMemo(() => judgeCoverage(cfg, coords, serviceIds ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg, coords?.lat, coords?.lng, key]);
  if (!v) return null;
  const ok = v.kind === 'covered';
  const B = ({ children }: { children: React.ReactNode }) => <Text style={{ fontWeight: '700' }}>{children}</Text>;
  return (
    <View style={{ flexDirection: 'row', gap: 8, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1,
      backgroundColor: ok ? '#ecfdf5' : '#fffbeb', borderColor: ok ? '#d1fae5' : '#fde68a' }}>
      <Text style={{ fontSize: 12 }}>{ok ? '✓' : '⚠️'}</Text>
      <Text style={{ flex: 1, fontSize: 12, color: ok ? '#047857' : '#92400e' }}>
        {v.kind === 'covered' && <>Inside the <B>{v.zoneName}</B> coverage area.</>}
        {v.kind === 'coming_soon' && <>This address is in <B>{v.zoneName}</B>, which is still <B>Coming soon</B>. You can still save it.</>}
        {v.kind === 'outside' && <>This address is <B>outside your coverage area</B>. You can still save it.</>}
        {v.kind === 'service' && <>
          <B>{v.blockedIds.map((id) => serviceName?.(id) || 'This service').join(', ')}</B>{' '}
          {v.blockedIds.length === 1 ? 'is' : 'are'} not offered in <B>{v.zoneName}</B>. You can still save it.
        </>}
      </Text>
    </View>
  );
}

export interface CoverageCheckItem {
  label: string
  coords: LatLng | null | undefined
  serviceIds?: Array<string | null | undefined>
}

/** True when nothing needs a warning or the admin goes ahead; false to go back. */
export async function confirmCoverage(
  qc: QueryClient,
  tenantId: string | null | undefined,
  items: CoverageCheckItem[],
  opts: { action: string; serviceName?: (id: string) => string },
): Promise<boolean> {
  if (!tenantId) return true;
  let cfg: any;
  try { cfg = await qc.fetchQuery(coverageConfigQuery(tenantId) as any); } catch { return true; }
  const seen = new Set<string>();
  const problems: Array<{ label: string; verdict: CoverageVerdict }> = [];
  for (const it of items) {
    if (!it.coords) continue;
    const k = pinKey(it.coords);
    if (seen.has(k)) continue;
    seen.add(k);
    const v = judgeCoverage(cfg, it.coords, it.serviceIds ?? []);
    if (v && v.kind !== 'covered') problems.push({ label: it.label, verdict: v });
  }
  if (!problems.length) return true;
  const reason = (v: CoverageVerdict) => {
    if (v.kind === 'outside') return 'is outside your coverage area.';
    if (v.kind === 'coming_soon') return `is in ${v.zoneName}, which is still Coming soon.`;
    if (v.kind === 'service') return `is in ${v.zoneName}, which doesn't offer ${v.blockedIds.map((id) => opts.serviceName?.(id) || 'this service').join(', ')}.`;
    return '';
  };
  const msg = problems.map((p) => `${p.label} ${reason(p.verdict)}`).join('\n\n') + '\n\nDo you still want to continue?';
  return new Promise<boolean>((resolve) => {
    Alert.alert('Outside coverage area', msg, [
      { text: 'Go back', style: 'cancel', onPress: () => resolve(false) },
      { text: `${opts.action} anyway`, onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}
