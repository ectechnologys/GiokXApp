// The Settings page, as the web admin's SettingsPage: the same sections in
// the same groups. On a phone held upright: the company logo (opens the menu)
// and a drop-down section picker, as the web's phone layout; on a fold phone
// opened up (or on its side): the fixed side list of sections. Each section
// lives in its own file under ./settings.
import { Award, Bell, Building2, Calendar, CalendarDays, ChevronDown, Clock, Coins, CreditCard, FileEdit, Globe, ImagePlus, Map as MapIcon, MapPin, MessageSquare, Receipt, Settings, UserCheck, Users } from 'lucide-react-native';
import { useEffect, useState, type ComponentType } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { G, Path } from 'react-native-svg';
import { useAdmin } from '../AdminData';
import { useMenu } from '../Shell';
import { blue, gray, Key } from '../ui';
import { PanelErrorBoundary, PlanAllowsCtx, usePlan } from './settings/common';
import { GeneralSettings } from './settings/General';
import { CompanySettings } from './settings/Company';
import { WorkingHoursSettings } from './settings/WorkingHours';
import { PublicHolidaysSettings } from './settings/PublicHolidays';
import { StaffOffDaysSettings } from './settings/StaffOffDays';
import { BookingsSettings } from './settings/Bookings';
import { MembershipSettings } from './settings/Membership';
import { PointsSettings } from './settings/Points';
import { PaymentSettings } from './settings/Payment';
import { BillingSettings } from './settings/Billing';
import { TeamSettings } from './settings/Team';
import { AssignmentSettings } from './settings/Assignment';
import { GpsTrackerSettings } from './settings/GpsTracker';
import { WabaSettings } from './settings/Waba';
import { ReviewsSettings } from './settings/Reviews';
import { WebsiteSettings } from './settings/Website';
import { CoverageSettings } from './settings/Coverage';
import { AppAdsSettings } from './settings/AppAds';
import { NotificationsSettings } from './settings/Notifications';

type IconT = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

/** The web's WhatsAppIcon: lucide's message-circle with its phone inside. */
function WhatsAppIcon({ size = 24, color = 'currentColor', strokeWidth = 2 }: { size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
      <G transform="translate(7.4 7) scale(0.36)" strokeWidth={5.5}>
        <Path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
      </G>
    </Svg>
  );
}

export const SECTIONS: { group: string; items: { id: string; icon: IconT; label: string }[] }[] = [
  { group: 'GENERAL', items: [
    { id: 'general', icon: Settings, label: 'General' },
    { id: 'company', icon: Building2, label: 'Company' },
  ]},
  { group: 'SCHEDULING', items: [
    { id: 'workhours', icon: Clock, label: 'Working Hours' },
    { id: 'holidays', icon: Calendar, label: 'Public Holidays' },
    { id: 'offdays', icon: FileEdit, label: 'Team Off-Days' },
  ]},
  { group: 'FEATURES', items: [
    { id: 'bookingsset', icon: CalendarDays, label: 'Bookings' },
    { id: 'membership', icon: Award, label: 'Membership' },
    { id: 'points', icon: Coins, label: 'Point' },
    { id: 'payment', icon: CreditCard, label: 'Payment' },
    { id: 'billingset', icon: Receipt, label: 'Billing' },
    { id: 'teamset', icon: Users, label: 'Team' },
    { id: 'assignment', icon: UserCheck, label: 'Assignment' },
    { id: 'gpsset', icon: MapPin, label: 'GPS Tracker' },
    { id: 'waba', icon: WhatsAppIcon, label: 'WABA' },
    { id: 'reviews', icon: MessageSquare, label: 'Reviews' },
  ]},
  { group: 'CONTENT', items: [
    { id: 'website', icon: Globe, label: 'Website' },
    { id: 'coverage', icon: MapIcon, label: 'Coverage Map' },
    { id: 'appads', icon: ImagePlus, label: 'App Ads' },
    { id: 'notifications', icon: Bell, label: 'Notifications' },
  ]},
];

// The section the admin was on when they last left the page (the web keeps
// it in the address bar as ?section=…).
let lastSection = 'general';
const isSection = (id?: string | null): id is string => !!id && SECTIONS.some(g => g.items.some(i => i.id === id));

/** `section`: the web's ?section= value — open on that section (an unknown
 *  id is ignored, as the web falls back to General). */
export function SettingsPage({ section: wanted }: { section?: string } = {}) {
  const { tenantId } = useAdmin();
  const menu = useMenu();
  const insets = useSafeAreaInsets();
  const [section, setSectionState] = useState(() => {
    if (isSection(wanted)) lastSection = wanted;
    return lastSection;
  });
  const setSection = (id: string) => { lastSection = id; setSectionState(id); };
  // A new ?section= while the page is open (e.g. a link to Settings → WABA).
  useEffect(() => { if (isSection(wanted)) { lastSection = wanted; setSectionState(wanted); } }, [wanted]);
  const [sectionMenuOpen, setSectionMenuOpen] = useState(false);
  const allSections = SECTIONS.flatMap(g => g.items);
  const currentSection = allSections.find(s => s.id === section) ?? allSections[0];
  const CurrentSectionIcon = currentSection.icon;
  // Lite / Pro / Max: cards tagged with a feature this plan lacks grey out.
  const { allows: planAllows } = usePlan(tenantId);

  const content = (
    <>
      {section === 'general' && <GeneralSettings tenantId={tenantId} />}
      {section === 'company' && <CompanySettings tenantId={tenantId} />}
      {section === 'workhours' && <WorkingHoursSettings tenantId={tenantId} />}
      {section === 'bookingsset' && <BookingsSettings tenantId={tenantId} />}
      {section === 'membership' && <MembershipSettings tenantId={tenantId} />}
      {section === 'points' && <PointsSettings tenantId={tenantId} />}
      {section === 'payment' && <PaymentSettings tenantId={tenantId} />}
      {section === 'billingset' && <BillingSettings tenantId={tenantId} />}
      {section === 'waba' && <WabaSettings tenantId={tenantId} />}
      {section === 'reviews' && <ReviewsSettings tenantId={tenantId} />}
      {section === 'notifications' && <NotificationsSettings tenantId={tenantId} />}
      {section === 'coverage' && <CoverageSettings tenantId={tenantId} />}
      {section === 'website' && <WebsiteSettings tenantId={tenantId} />}
      {section === 'appads' && <AppAdsSettings tenantId={tenantId} />}
      {section === 'teamset' && <TeamSettings tenantId={tenantId} />}
      {section === 'assignment' && <AssignmentSettings tenantId={tenantId} />}
      {section === 'gpsset' && <GpsTrackerSettings tenantId={tenantId} />}
      {section === 'holidays' && (
        <PanelErrorBoundary>
          <PublicHolidaysSettings tenantId={tenantId} />
        </PanelErrorBoundary>
      )}
      {section === 'offdays' && (
        <PanelErrorBoundary>
          <StaffOffDaysSettings tenantId={tenantId} />
        </PanelErrorBoundary>
      )}
    </>
  );

  return (
    <PlanAllowsCtx.Provider value={planAllows}>
      <View style={{ flex: 1, backgroundColor: gray[50], paddingTop: menu.isMobile ? insets.top : 0, flexDirection: menu.isMobile ? 'column' : 'row' }}>
        {menu.isMobile ? (
          /* Phone: logo + a drop-down section picker */
          <View style={s.mobileBar}>
            <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu" style={{ justifyContent: 'center' }}>
              {menu.renderLogo(40)}
            </Pressable>
            <Pressable onPress={() => setSectionMenuOpen(o => !o)} style={({ pressed }) => [s.picker, pressed && { backgroundColor: gray[100] }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
                <View style={s.pickerIcon}><CurrentSectionIcon size={14} color={blue} strokeWidth={2} /></View>
                <Text style={s.pickerText} numberOfLines={1}>{currentSection.label}</Text>
              </View>
              <ChevronDown size={16} color={gray[400]} strokeWidth={2.5} style={{ transform: [{ rotate: sectionMenuOpen ? '180deg' : '0deg' }] }} />
            </Pressable>
          </View>
        ) : (
          /* Wide screen: fixed side list of sections */
          <ScrollView style={s.aside} contentContainerStyle={{ padding: 12 }}>
            {SECTIONS.map(g => (
              <View key={g.group} style={{ marginBottom: 16 }}>
                <Text style={[s.group, { paddingHorizontal: 8, marginBottom: 6 }]}>{g.group}</Text>
                {g.items.map(item => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return active ? (
                    <Key key={item.id} tone="on" onPress={() => setSection(item.id)} style={{ marginBottom: 2, alignItems: 'stretch' }}>
                      <View style={s.navRow}><Icon size={16} color="#fff" strokeWidth={2} /><Text style={[s.navText, { color: '#fff' }]} numberOfLines={1}>{item.label}</Text></View>
                    </Key>
                  ) : (
                    <Pressable key={item.id} onPress={() => setSection(item.id)} style={({ pressed }) => [{ borderRadius: 8, marginBottom: 2 }, pressed && { backgroundColor: gray[100] }]}>
                      <View style={s.navRow}><Icon size={16} color={gray[600]} strokeWidth={2} /><Text style={s.navText} numberOfLines={1}>{item.label}</Text></View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        )}

        {/* Content */}
        <ScrollView key={section} style={{ flex: 1 }} contentContainerStyle={{ padding: menu.isMobile ? 16 : 28, paddingBottom: (menu.isMobile ? 16 : 28) + insets.bottom + 24 }}
          keyboardShouldPersistTaps="handled">
          {content}
        </ScrollView>

        {menu.isMobile && sectionMenuOpen && (
          <Modal transparent animationType="fade" visible onRequestClose={() => setSectionMenuOpen(false)}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setSectionMenuOpen(false)} />
            <View style={[s.dropdown, { top: insets.top + 60 }]}>
              <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ padding: 8 }}>
                {SECTIONS.map(g => (
                  <View key={g.group} style={{ marginBottom: 8 }}>
                    <Text style={[s.group, { paddingHorizontal: 6, marginTop: 4, marginBottom: 4 }]}>{g.group}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {g.items.map(item => {
                        const Icon = item.icon;
                        const active = section === item.id;
                        const pick = () => { setSection(item.id); setSectionMenuOpen(false); };
                        return active ? (
                          <Key key={item.id} tone="on" radius={12} onPress={pick} style={s.cell}>
                            <View style={s.cellRow}><Icon size={16} color="#fff" strokeWidth={2} /><Text style={[s.cellText, { color: '#fff' }]} numberOfLines={1}>{item.label}</Text></View>
                          </Key>
                        ) : (
                          <Pressable key={item.id} onPress={pick} style={({ pressed }) => [s.cell, { borderRadius: 12 }, pressed && { backgroundColor: gray[50] }]}>
                            <View style={s.cellRow}><Icon size={16} color={gray[600]} strokeWidth={2} /><Text style={s.cellText} numberOfLines={1}>{item.label}</Text></View>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </ScrollView>
            </View>
          </Modal>
        )}
      </View>
    </PlanAllowsCtx.Provider>
  );
}

const s = StyleSheet.create({
  mobileBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: gray[100] },
  picker: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: gray[50], paddingHorizontal: 12, paddingVertical: 8 },
  pickerIcon: { width: 24, height: 24, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  pickerText: { fontWeight: '600', fontSize: 14, color: gray[800], flexShrink: 1 },
  aside: { width: 208, flexGrow: 0, backgroundColor: '#fff', borderRightWidth: 1, borderRightColor: gray[100] },
  group: { fontSize: 10, fontWeight: '700', letterSpacing: 1.5, color: gray[400] },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, alignSelf: 'stretch' },
  navText: { fontSize: 14, color: gray[600], flexShrink: 1 },
  dropdown: { position: 'absolute', left: 12, right: 12, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: gray[100], elevation: 12, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  cell: { width: '48.5%', alignItems: 'stretch' },
  cellRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  cellText: { fontSize: 14, color: gray[600], flexShrink: 1 },
});
