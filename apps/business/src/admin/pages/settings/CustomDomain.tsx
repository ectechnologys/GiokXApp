// Settings → Website → "Your website address": the web's CustomDomainCard
// (SettingsPage.tsx), same edge function (tenant-domain-provision), queries,
// polling and texts. Links open in the phone's browser.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { ask } from '../../dialogs';
import { supabase, SUPABASE_URL } from '../../supabase';
import { blue, gray } from '../../ui';
import { useTenant } from '../../web/data';
import { Button, c, copyText, PlanGate, SettingCard } from './common';

/** The platform's own domain (web lib/tenantHost PLATFORM_BASE_DOMAIN). */
export const PLATFORM_BASE_DOMAIN = 'giokx.com';
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

// Two-label public suffixes we serve customers in. Needed because label counting
// alone can't tell chiams.com.my (a ROOT domain) from www.sparkle.com — both are
// three labels. Getting this wrong tells the tenant to create the wrong record.
const MULTI_LABEL_TLDS = [
  'com.my', 'net.my', 'org.my', 'edu.my', 'gov.my', 'com.sg', 'com.au', 'net.au',
  'org.au', 'co.uk', 'org.uk', 'co.nz', 'co.id', 'co.th', 'com.ph', 'com.hk', 'com.cn',
];
/** Is this the registrable root (chiams.com.my) rather than a subdomain? */
export function isApexDomain(domain: string): boolean {
  const parts = domain.split('.');
  return MULTI_LABEL_TLDS.includes(parts.slice(-2).join('.')) ? parts.length === 3 : parts.length === 2;
}
/** Drop the www. form when its root is also present — they serve the same site,
 *  so listing both is noise. */
export function canonicalDomains(list: string[]): string[] {
  return list.filter(d => !(d.startsWith('www.') && list.includes(d.slice(4))));
}

/** The DNS record name a registrar expects: "@" at the root, else the label. */
export function dnsRecordName(domain: string): string {
  return isApexDomain(domain) ? '@' : domain.split('.')[0];
}

const open = (url: string) => { void Linking.openURL(url).catch(() => {}); };

// ─── Custom domain (tenant-facing) ────────────────────────────────────────────
// Tenants connect a domain they own. When Cloudflare for SaaS is configured the
// whole thing is self-serve; with those secrets absent it degrades to the old
// flow — the domain is recorded as pending for the platform admin to activate.
export function CustomDomainCard({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const { data: tenant } = useTenant(tenantId);
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const call = async (payload: Record<string, unknown>) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Not signed in');
    const res = await fetch(`${SUPABASE_URL}/functions/v1/tenant-domain-provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(payload),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.error) throw new Error(d.error || `Request failed (${res.status})`);
    return d;
  };

  const { data: cfg } = useQuery({
    queryKey: ['tenant-domain-config'],
    queryFn: () => call({ action: 'config' }) as Promise<{
      automated: boolean; cnameTarget: string
      /** Whether the platform's Cloudflare token is accepted by Cloudflare. */
      cloudflare?: { ok: boolean | null; status: string; message: string | null }
      // Whether live domains could be added to the Google Maps key's allow-list.
      mapsKey?: { configured: boolean; ok: boolean; added: string[]; error: string | null }
    }>,
    staleTime: 5 * 60_000,
  });

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['tenant-domains-full', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from('tenant_domains')
        .select('id, domain, status, cf_status, cf_error, created_at').eq('tenant_id', tenantId)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; domain: string; status: string | null; cf_status: string | null; cf_error: string | null; created_at: string }>;
    },
    enabled: !!tenantId,
    // While anything is still pending, poll — a certificate can finish issuing
    // minutes after the tenant adds the DNS record, with no event to tell us.
    refetchInterval: (q) => ((q.state.data ?? []) as any[]).some(r => (r.status ?? 'pending') !== 'active') ? 20_000 : false,
  });

  // What each pending hostname's DNS currently points at, from the last refresh.
  const [dnsById, setDnsById] = useState<Record<string, { current: string | null; ok: boolean | null; expected: string }>>({});
  const refreshAll = async () => {
    const pending = rows.filter(r => (r.status ?? 'pending') !== 'active');
    for (const r of pending) {
      try {
        const res = await call({ action: 'refresh', id: r.id }) as { dns?: { current: string | null; ok: boolean | null; expected: string } };
        if (res?.dns) setDnsById(d => ({ ...d, [r.id]: res.dns! }));
      } catch { /* keep going */ }
    }
    qc.invalidateQueries({ queryKey: ['tenant-domains-full', tenantId] });
  };
  // Run it once when there is something pending, so the card explains itself on open.
  const pendingKey = rows.filter(r => (r.status ?? 'pending') !== 'active').map(r => r.id).join(',');
  useEffect(() => { if (pendingKey) void refreshAll(); }, [pendingKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The tenant's built-in address, and what tenants point their CNAME at.
  const fallback = tenant?.subdomain ? `${tenant.subdomain}.${PLATFORM_BASE_DOMAIN}` : '';
  const target = cfg?.cnameTarget || fallback;

  const add = async () => {
    setBusy(true); setErr(null);
    try {
      await call({ action: 'create', tenantId, domain });
      setDomain('');
      qc.invalidateQueries({ queryKey: ['tenant-domains-full', tenantId] });
      qc.invalidateQueries({ queryKey: ['tenant-domains', tenantId] });
    } catch (e: any) {
      setErr(e?.message ?? 'Could not add that domain.');
    } finally { setBusy(false); }
  };

  // Group the root and its www sibling into one entry.
  const families = useMemo(() => {
    const map = new Map<string, typeof rows>();
    for (const r of rows) {
      const bare = r.domain.replace(/^www\./, '');
      const apex = isApexDomain(bare) ? bare : r.domain;
      map.set(apex, [...(map.get(apex) ?? []), r]);
    }
    // Root first within each group, so the @ record is read before www.
    for (const [, list] of map) list.sort((a, b) => a.domain.length - b.domain.length);
    return [...map.entries()];
  }, [rows]);

  const removeFamily = async (apex: string, members: typeof rows) => {
    if (!(await ask(`Disconnect ${apex}? Your site stays available on your normal address.`))) return;
    for (const m of members) { try { await call({ action: 'delete', id: m.id }); } catch { /* keep going */ } }
    qc.invalidateQueries({ queryKey: ['tenant-domains-full', tenantId] });
    qc.invalidateQueries({ queryKey: ['tenant-domains', tenantId] });
  };

  const small = { fontSize: 11, color: gray[500], lineHeight: 16 } as const;
  const link = { fontSize: 11, fontWeight: '600', color: blue } as const;

  return (
    <SettingCard title="Your website address" subtitle="Your site is live on the address below. You can also connect a domain you own.">
      {cfg?.cloudflare?.ok === false && (
        <Text style={{ fontSize: 12, color: '#b91c1c', backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fee2e2', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, marginBottom: 12, lineHeight: 17 }}>
          Cloudflare is rejecting the platform's API token
          (<Text style={{ fontFamily: MONO }}>CLOUDFLARE_API_TOKEN</Text>: {cfg.cloudflare.status}). Custom domains
          cannot be added or verified until a valid token is saved in Supabase secrets. Your built-in
          address is unaffected.
        </Text>
      )}
      {!!fallback && (
        <View style={{ borderWidth: 1, borderColor: gray[200], backgroundColor: 'rgba(249,250,251,0.6)', borderRadius: 12, padding: 12, marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], fontFamily: MONO, flexShrink: 1 }}>{fallback}</Text>
            <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 0.8, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: '#eff6ff', color: blue, overflow: 'hidden' }}>DEFAULT</Text>
            <View style={{ flex: 1 }} />
            <Pressable hitSlop={6} onPress={() => { void copyText(`https://${fallback}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: gray[500] }}>{copied ? 'Copied' : 'Copy'}</Text>
            </Pressable>
            <Pressable hitSlop={6} onPress={() => open(`https://${fallback}`)}><Text style={link}>Open ↗</Text></Pressable>
          </View>
          <Text style={[small, { marginTop: 4 }]}>Your built-in address — always active, nothing to set up.</Text>
        </View>
      )}

      {cfg?.mapsKey?.configured && !cfg.mapsKey.ok && families.length > 0 && (
        <Text style={{ fontSize: 11, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12, backgroundColor: '#fffbeb', color: '#92400e', borderWidth: 1, borderColor: '#fef3c7', lineHeight: 16 }}>
          Maps and address search could not be switched on for your own domain yet. They still work on your built-in address. If this stays for more than an hour, contact support.
        </Text>
      )}

      {isLoading ? (
        <Text style={{ fontSize: 12, color: gray[400], paddingVertical: 8 }}>Loading…</Text>
      ) : families.length > 0 ? (
        <View style={{ gap: 8, marginBottom: 12 }}>
          {families.map(([apex, members]) => {
            const live = members.every(m => (m.status ?? 'pending') === 'active');
            const fErr = members.map(m => m.cf_error).find(Boolean);
            const hasApex = members.some(m => isApexDomain(m.domain));
            return (
              <View key={apex} style={{ borderWidth: 1, borderColor: gray[200], borderRadius: 12, padding: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], fontFamily: MONO, flexShrink: 1 }}>{apex}</Text>
                  <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 0.8, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden',
                    backgroundColor: live ? '#ecfdf5' : '#fffbeb', color: live ? '#059669' : '#d97706' }}>
                    {live ? 'LIVE' : 'WAITING FOR DNS'}
                  </Text>
                  <View style={{ flex: 1 }} />
                  {live && <Pressable hitSlop={6} onPress={() => open(`https://${apex}`)}><Text style={link}>Open ↗</Text></Pressable>}
                  <Pressable hitSlop={8} onPress={() => removeFamily(apex, members)} accessibilityLabel="Disconnect" style={{ paddingHorizontal: 4 }}>
                    <Trash2 size={14} color="#f87171" strokeWidth={2} />
                  </Pressable>
                </View>
                {!live && (
                  <View style={{ marginTop: 8 }}>
                    <Text style={small}>Add {members.length > 1 ? 'these records' : 'this record'} at your domain registrar:</Text>
                    <View style={{ marginTop: 6, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[100], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, gap: 8 }}>
                      {members.map(m => {
                        const d = dnsById[m.id];
                        const mono = { fontFamily: MONO, fontSize: 11, color: gray[700] } as const;
                        return (
                          <View key={m.id}>
                            <Text style={mono}>Type: <Text style={{ fontWeight: '700' }}>CNAME</Text></Text>
                            <Text style={mono}>Name: <Text style={{ fontWeight: '700' }}>{dnsRecordName(m.domain)}</Text></Text>
                            <Text style={mono} selectable>Value: <Text style={{ fontWeight: '700' }}>{target || 'contact support'}</Text></Text>
                            {d && d.ok === true && (
                              <Text style={{ fontSize: 11, color: '#059669', marginTop: 2 }}>✓ Points at {d.expected}. Waiting for Cloudflare to finish issuing the certificate.</Text>
                            )}
                            {d && d.ok === false && (
                              <Text style={{ fontSize: 11, color: '#b45309', marginTop: 2 }}>
                                Currently points at <Text style={{ fontWeight: '700' }}>{d.current ?? 'nothing yet'}</Text> — change it to <Text style={{ fontWeight: '700' }}>{d.expected}</Text>.
                              </Text>
                            )}
                          </View>
                        );
                      })}
                    </View>
                    {members.length > 1 && (
                      <Text style={[small, { marginTop: 6 }]}>Both are needed so visitors reach you with or without <Text style={{ fontFamily: MONO }}>www</Text>.</Text>
                    )}
                    {hasApex && (
                      <Text style={{ fontSize: 11, color: '#b45309', backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginVertical: 6, lineHeight: 16 }}>
                        Many registrars don't allow a CNAME at the root (the <Text style={{ fontFamily: MONO }}>@</Text> record).
                        If yours refuses, move this domain's DNS to Cloudflare, which supports it.
                      </Text>
                    )}
                    <Text style={small}>
                      {cfg?.automated
                        ? 'We check every few seconds. Once the records are live we issue the SSL certificates automatically — usually a few minutes.'
                        : 'Once the DNS is in place we activate it — usually within one business day.'}
                    </Text>
                    {!!fErr && <Text style={{ fontSize: 11, color: '#dc2626', marginTop: 4 }}>{fErr}</Text>}
                  </View>
                )}
              </View>
            );
          })}
          {cfg?.automated && rows.some(r => (r.status ?? 'pending') !== 'active') && (
            <Pressable hitSlop={6} onPress={refreshAll} style={{ alignSelf: 'flex-start' }}><Text style={link}>Check now</Text></Pressable>
          )}
        </View>
      ) : null}

      {families.length > 0 ? (
        <Text style={{ fontSize: 11, color: gray[500], backgroundColor: gray[50], borderWidth: 1, borderColor: gray[100], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, lineHeight: 16 }}>
          One custom domain per business. Disconnect{' '}
          <Text style={{ fontFamily: MONO }}>{families[0][0]}</Text> above to connect a different one —
          your built-in address keeps working either way.
        </Text>
      ) : (
        <PlanGate tenantId={tenantId} feature="custom_domain">
          <View>
            <Text style={{ fontSize: 12, fontWeight: '500', color: gray[700], marginBottom: 6 }}>Add a domain</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput value={domain} onChangeText={setDomain} onSubmitEditing={add} returnKeyType="done"
                placeholder="www.yourbusiness.com" placeholderTextColor={gray[400]} autoCapitalize="none" autoCorrect={false} keyboardType="url"
                style={[c.input, { flex: 1 }]} />
              <Button size="sm" onPress={add} disabled={busy || !domain.trim()}>{busy ? 'Adding…' : 'Add'}</Button>
            </View>
            {!!err && <Text style={{ fontSize: 12, color: '#dc2626', backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fee2e2', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, marginTop: 8 }}>{err}</Text>}
            <Text style={{ fontSize: 11, color: gray[400], marginTop: 8, lineHeight: 16 }}>
              We connect both the plain and <Text style={{ fontFamily: MONO }}>www</Text> versions, so visitors reach you either way —
              you'll get a DNS record to add for each. Optional: your default address keeps working regardless.
            </Text>
          </View>
        </PlanGate>
      )}
    </SettingCard>
  );
}
