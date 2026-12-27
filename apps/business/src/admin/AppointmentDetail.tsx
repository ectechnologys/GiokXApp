// The web admin's "Appointment Details" window: customer (crown for a member),
// email, phone with WhatsApp, address with a map link, date and time, the
// service and add-ons with the total, points redeemed and balance rows, and
// the Status / Payment pickers that run the web's billing logic.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useRef, useState } from 'react';
import { BookingPhotos } from './BookingPhotos';
import { AdminChatSection } from './pages/chats/AdminChatSection';
import { PlaceMap } from './PlaceMap';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, Clock, Coins, Copy, CreditCard, Crown, ExternalLink, Gift, Hash, Home, Mail, MapPin, MessageCircle, Move, Pencil, Phone, User } from 'lucide-react-native';
import { Select } from './form';
import * as Clipboard from 'expo-clipboard';
import { ActivityIndicator } from 'react-native';
import { ask, tell } from './dialogs';
import { notifyBooking } from './web/notify';
import { useAdmin } from './AdminData';
import { priceMemberAddonSet, resolveSlotPrice } from './calendar';
import { supabase } from './supabase';
import { blue, gray, useKeyboardHeight } from './ui';
import { formatBookingId } from './web/bookingId';
import { useAddons, usePeakPricingRules, useServices, useSettings } from './web/data';
import { applyPeak, peakServiceMember, type PeakRule } from './web/peakPricing';
import { splitPhone } from './web/phone';
import { readSpecialDiscount, specialDiscountFor, specialDiscountLabel } from './web/specialDiscount';
import { computeTax, type TaxMode } from './web/tax';
import { serviceSlotMinutes } from './web/serviceDuration';
import type { Booking, BookingStatus, PaymentStatus } from './web/types';
import { serviceChangedSinceBill, pendingPaidBills } from './web/calendarMaps';

const STATUS_LABEL: Record<string, string> = { pending: 'Pending', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
const PAY_LABEL: Record<string, string> = {
  unpaid: 'Unpaid', paid: 'Paid', cash: 'Cash', partial: 'Partial', redemption: 'Redemption', refund: 'Refund', package: 'Package',
};
type Breakdown = { paid: number; cash: number; redemption: number };
type Bill = { id: string; payment_status: 'paid' | 'cash' | 'redemption'; total_amount: number };

export function AppointmentDetail({
  booking: b, onClose, initialPointsRedeemed = 0, initialIsMember = false, initialAddonsMember,
  initialBilledTotal = 0, initialBilledTax = 0, initialBilledSubtotal, initialBilledTaxRate, initialBilledTaxMode,
  initialPkgApplied = 0, initialBilledBreakdown, initialBills, rescheduled, billedServices, initialCustPrefs, onStatusChange, onPaymentChange, onEdit, onDelete,
}: {
  booking: Booking
  onClose: () => void
  initialPointsRedeemed?: number
  /** web: member_at_booking ?? isMemberOnDate(custMem, booking_date), from the parent. */
  initialIsMember?: boolean
  initialAddonsMember?: boolean
  initialBilledTotal?: number
  /** The billed tax snapshot from the booking's invoice (web initialBilledTax…). */
  initialBilledTax?: number
  initialBilledSubtotal?: number
  initialBilledTaxRate?: number
  initialBilledTaxMode?: 'inclusive' | 'exclusive'
  initialPkgApplied?: number
  initialBilledBreakdown?: Breakdown
  initialBills?: Bill[]
  /** Set when the customer rescheduled this booking; refund = credit returned then. */
  rescheduled?: { refund: number }
  /** Service names on this booking's latest bill — to spot a service changed after payment. */
  billedServices?: string[]
  /** Per-customer preferences/coins/membership snapshot from the parent's tenant-wide
   *  membership map (web initialCustPrefs). Seeds the prefs query so the header
   *  (crown, coin badge, preference chips) renders in its final shape on the first frame. */
  initialCustPrefs?: any
  onStatusChange: (id: string, s: BookingStatus) => void
  onPaymentChange: (id: string, s: PaymentStatus) => void
  onEdit: () => void
  onDelete: (id: string) => void
}) {
  const booking = b;
  const { tenantId } = useAdmin();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  const { data: services = [] } = useServices(tenantId);
  const { data: addons = [] } = useAddons(tenantId);
  const { data: settings } = useSettings(tenantId);
  const { data: peakRules = [] } = usePeakPricingRules(tenantId);
  // web: settings?.currency ?? 'RM', then the amount with 2 decimals.
  const cur = (settings as any)?.currency ?? 'RM';
  const money = (n: number) => `${cur}${n.toFixed(2)}`;
  const pointsName = (settings as any)?.points_display_name || 'C Coins';

  // ── The web modal's state (AppointmentDetailModal) ──
  const [pointsRedeemedOverride, setPointsRedeemedOverride] = useState<number | null>(null);
  const pointsRedeemed = pointsRedeemedOverride ?? initialPointsRedeemed;
  const wasLocalRefund = useRef(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [localStatus, setLocalStatus] = useState<BookingStatus>(b.status);
  const [localPayment, setLocalPayment] = useState<PaymentStatus>(b.payment_status);
  const [pkgAppliedOverride, setPkgAppliedOverride] = useState<number | null>(null);
  const pkgAppliedLocal = pkgAppliedOverride !== null ? Math.max(pkgAppliedOverride, initialPkgApplied) : initialPkgApplied;
  const [billedTotalOverride, setBilledTotalOverride] = useState<number | null>(null);
  const billedTotalLocal = billedTotalOverride !== null ? Math.max(billedTotalOverride, initialBilledTotal) : initialBilledTotal;
  const [billedBreakdownOverride, setBilledBreakdownOverride] = useState<Breakdown | null>(null);
  const effectiveBreakdown: Breakdown = (() => {
    const base = initialBilledBreakdown ?? { paid: 0, cash: 0, redemption: 0 };
    if (!billedBreakdownOverride) return base;
    return {
      paid: Math.max(base.paid, billedBreakdownOverride.paid),
      cash: Math.max(base.cash, billedBreakdownOverride.cash),
      redemption: Math.max(base.redemption, billedBreakdownOverride.redemption),
    };
  })();

  const { data: custPrefsRaw } = useQuery({
    queryKey: ['customer-prefs', tenantId, booking.customer_phone],
    queryFn: async () => {
      const phone = (booking.customer_phone ?? '').trim().replace(/\D/g, '').slice(-8);
      const { data } = await supabase.from('customers')
        .select('preferred_staff,alternative_cleaner,free_provide,c_coins,is_member,c_coins_start,c_coins_expires,phone_country_code,special_discount_value,special_discount_type,special_discount_applies_to')
        .eq('tenant_id', tenantId).ilike('phone', `%${phone}%`).maybeSingle();
      return data ?? {};
    },
    enabled: !!booking.customer_phone,
    staleTime: 3000,
    // Seed from the parent's snapshot; stale at once so the refetch still runs.
    initialData: initialCustPrefs ?? undefined,
    initialDataUpdatedAt: 0,
  });
  const custPrefs = custPrefsRaw ?? {};
  const custCoins = Number((custPrefs as any).c_coins ?? 0);

  // The country code for a booking phone stored without one: the linked
  // account's code (by customer_id), then the fuzzy phone match, then +60 (web).
  const barePhone = !!booking.customer_phone && !booking.customer_phone.trim().startsWith('+');
  const { data: linkedPhoneCode } = useQuery({
    queryKey: ['booking-phone-code', tenantId, booking.id],
    queryFn: async () => {
      const { data: appt, error } = await supabase.from('appointments').select('customer_id').eq('id', booking.id).maybeSingle();
      if (error) throw error;
      if (!appt?.customer_id) return null;
      const { data: c, error: e2 } = await supabase.from('customers').select('phone_country_code')
        .eq('tenant_id', tenantId).eq('id', appt.customer_id).maybeSingle();
      if (e2) throw e2;
      return ((c as any)?.phone_country_code as string | null) ?? null;
    },
    enabled: barePhone,
    staleTime: 5 * 60 * 1000,
  });
  const phoneParts = splitPhone(booking.customer_phone, linkedPhoneCode ?? (custPrefs as any).phone_country_code ?? '+60');
  const fullPhone = booking.customer_phone ? `${phoneParts.dialCode} ${phoneParts.national}` : '';

  // ── Pricing — verbatim from the web modal ──
  const addonIds: string[] = (b as any).selected_addon_ids ?? [];
  // Keep pick order so 'single' mode prices the first-picked special at member price.
  const bookingAddons = addonIds.map((id) => addons.find((a) => a.id === id) as any).filter((a: any) => !!a);
  const svc = services.find((s) => s.id === booking.service_id);
  // Locked to the parent's snapshot (date-aware membership).
  const isMember = initialIsMember;
  const member = isMember;
  const emDetail = peakServiceMember(booking.booking_date ?? '', booking.service_id, isMember, peakRules as PeakRule[]);
  const listServicePrice = applyPeak(resolveSlotPrice(svc as any, booking.start_time ?? '', emDetail), booking.booking_date ?? '', booking.service_id, isMember, peakRules as PeakRule[]);
  // Price lock for settled bookings: a paid/cash booking with a finalised bill
  // keeps the price it was billed at (only derivable with no add-ons).
  const detailIsPaid = localPayment === 'paid' || localPayment === 'cash';
  // A PAID booking keeps the tax RATE + MODE it was billed at; UNPAID uses the current setting.
  const detailTaxRate = (detailIsPaid && initialBilledTaxRate != null) ? initialBilledTaxRate : (Number((settings as any)?.tax_rate) || 0);
  const detailTaxMode = ((detailIsPaid && initialBilledTaxMode) ? initialBilledTaxMode : ((settings as any)?.tax_mode ?? 'exclusive')) as TaxMode;
  const detailTaxName = ((settings as any)?.tax_name as string) || 'Tax';
  // Tax actually billed (invoice tax_amount); 0 for a booking paid before tax existed.
  const paidTax = Math.max(0, Math.round(initialBilledTax * 100) / 100);
  // Special Discount frozen on the booking at creation.
  const specialDiscountAmt = Math.max(0, Number((booking as any).special_discount_amount ?? 0) || 0);
  const servicePrice = (() => {
    if (localPayment !== 'paid' && localPayment !== 'cash') return listServicePrice;
    if (bookingAddons.length > 0) return listServicePrice;
    // Customer-rescheduled: priced as it now is (new date/service), not as billed.
    if (rescheduled) return listServicePrice;
    // Office changed the service after payment: priced as it now is, so the
    // difference shows as Balance Due (web parity).
    if (serviceChangedSinceBill(billedServices, (svc as any)?.name, services as any)) return listServicePrice;
    const settled = billedTotalLocal + pointsRedeemed + pkgAppliedLocal;
    if (settled <= 0) return listServicePrice;
    // Prefer the invoice's exact PRE-tax subtotal (GROSS — the discount rides on the document).
    if (detailTaxMode === 'exclusive' && initialBilledSubtotal != null && initialBilledSubtotal > 0) {
      return Math.round(initialBilledSubtotal * 100) / 100;
    }
    // Fallback: the settled amount is tax-INCLUSIVE.
    return detailTaxMode === 'exclusive'
      ? Math.max(0, Math.round((settled - paidTax + specialDiscountAmt) * 100) / 100)
      : Math.round((settled + specialDiscountAmt) * 100) / 100;
  })();
  const memberAddonMode = ((settings as any)?.member_special_addon_mode ?? 'all') as 'single' | 'all';
  // Add-ons follow their own member flag when set; else the service's status.
  const addonMember = initialAddonsMember ?? isMember;
  const bookingAddonEff = priceMemberAddonSet(bookingAddons.map((a: any) => ({
    id: a.id, price: Number(a.price ?? 0), is_member_special: a.is_member_special === true, member_price: Number(a.member_price ?? 0),
  })), addonMember, memberAddonMode);
  const lines = bookingAddons.map((a: any) => ({ id: a.id as string, name: a.name as string, price: bookingAddonEff.get(a.id) ?? Number(a.price ?? 0) }));
  const grossBeforeDiscount = Math.round((servicePrice + lines.reduce((sum: number, l: { price: number }) => sum + l.price, 0)) * 100) / 100;
  const totalAmount = Math.max(0, Math.round((grossBeforeDiscount - specialDiscountAmt) * 100) / 100);
  // Discount label with its rate only while the customer's current setting reconciles with the frozen amount.
  const detailSdCfg = specialDiscountFor(readSpecialDiscount(settings as any), custPrefs as any);
  const detailSdBase = detailSdCfg.appliesTo === 'services' ? servicePrice
    : detailSdCfg.appliesTo === 'addons' ? Math.max(0, grossBeforeDiscount - servicePrice)
    : grossBeforeDiscount;
  const detailSdRate = (detailSdCfg.type === 'percentage' && detailSdCfg.value > 0 && detailSdBase > 0
    && Math.abs(specialDiscountAmt - detailSdBase * detailSdCfg.value / 100) < 0.02)
    ? detailSdCfg.value : 0;
  // The (tax-inclusive) total: the settled amount when paid, else the live price.
  // Money billed, NET of credit a customer reschedule gave back (2026-12-25):
  // paid 63 + balance 27, then moved to a RM 63 service with RM 27 returned →
  // 63, not 90. Without this the RM 27 showed as a "Round up" on the total and,
  // with the refund also taken off what was paid, as a phantom Balance Due.
  const billedNetLocal = Math.max(0, Math.round((billedTotalLocal - (rescheduled?.refund ?? 0)) * 100) / 100);
  const inclusiveBase = Math.round((detailIsPaid ? Math.max(totalAmount, billedNetLocal) : totalAmount) * 100) / 100;
  const detailTaxRoundUp = (settings as any)?.tax_round_up === true;
  const detailTax = detailTaxRate <= 0
    ? 0
    : detailTaxMode === 'inclusive'
      ? computeTax(inclusiveBase, detailTaxRate, 'inclusive', !detailIsPaid && detailTaxRoundUp).tax
      : (detailIsPaid ? paidTax : computeTax(totalAmount, detailTaxRate, 'exclusive', detailTaxRoundUp).tax);
  // Round-up shown as its own line (never folded into the tax).
  const detailRound = detailTaxMode === 'inclusive'
    ? 0
    : (detailIsPaid
        ? Math.max(0, Math.round((billedNetLocal - totalAmount - detailTax) * 100) / 100)
        : computeTax(totalAmount, detailTaxRate, 'exclusive', detailTaxRoundUp).rounding);
  const totalWithTax = detailTaxMode === 'inclusive'
    ? inclusiveBase
    : Math.round((totalAmount + detailTax + detailRound) * 100) / 100;

  // Package applied amount: localPayment (instant) or persisted from billing.
  const pkgApplied = localPayment === 'refund' ? 0
    : localPayment === 'package' ? (servicePrice || 0)
    : pkgAppliedLocal;
  const { data: hasMatchingPackage = false } = useQuery({
    queryKey: ['booking-has-matching-pkg', tenantId, booking.customer_phone, booking.service_id],
    queryFn: async () => {
      const phone = (booking.customer_phone ?? '').trim().replace(/\D/g, '').slice(-8);
      if (!phone || !booking.service_id) return false;
      const { data: cust } = await supabase.from('customers').select('id').eq('tenant_id', tenantId)
        .ilike('phone', `%${phone}%`).limit(1).maybeSingle();
      if (!cust) return false;
      const { data: pkgs } = await supabase.from('customer_packages')
        .select('id,service_id,total_sessions,used_sessions').eq('customer_id', cust.id).eq('service_id', booking.service_id);
      return (pkgs ?? []).some((p: any) => (p.used_sessions ?? 0) < (p.total_sessions ?? 0));
    },
    enabled: !!booking.customer_phone && !!booking.service_id,
    staleTime: 30000,
  });

  // Manual "Email details" (web): the Confirmation template to the customer.
  const custEmail = (booking.customer_email ?? (booking as any).guest_email ?? '') as string;
  const [mailingDetails, setMailingDetails] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const emailDetails = async () => {
    if (!custEmail) { void tell('This booking has no customer email on file.'); return; }
    if (!(await ask(`Email the booking details to ${custEmail}?`))) return;
    setMailingDetails(true);
    const r = await notifyBooking(tenantId, 'booking_confirmed', booking.id, { to: custEmail });
    setMailingDetails(false);
    if (!(r && (r as any).sent > 0)) void tell('Could not send — check Settings → Notifications (email enabled, API key, verified sender).');
  };

  // "Charge my saved card after the job": the card on file and how the charge went.
  const { data: cardInfo } = useQuery({
    queryKey: ['booking-card-charge', tenantId, booking.id],
    queryFn: async () => {
      const { data: appt } = await supabase.from('appointments').select('pay_by_card, customer_id').eq('id', booking.id).maybeSingle();
      if (!(appt as any)?.pay_by_card) return null;
      const [{ data: card }, { data: tries }] = await Promise.all([
        supabase.from('customer_cards').select('brand, last4').eq('tenant_id', tenantId)
          .eq('customer_id', (appt as any).customer_id).eq('status', 'active').eq('is_default', true).maybeSingle(),
        supabase.from('card_charges').select('attempt, status, error, amount_cents, created_at, charged_by')
          .eq('appointment_id', booking.id).order('attempt', { ascending: false }).limit(1),
      ]);
      return { card: card as { brand: string | null; last4: string | null } | null, last: ((tries ?? [])[0] ?? null) as { attempt: number; status: string; error: string | null; amount_cents: number | null; charged_by: string | null } | null };
    },
    staleTime: 15_000,
  });
  // "Charge saved card" (2026-12-27), as the web: an admin tries the saved card
  // again after the automatic charge declined or was skipped (admin-charge-card).
  const [charging, setCharging] = useState(false);
  const chargeSavedCard = async (cardLabel: string) => {
    if (charging) return;
    if (!(await ask(`Charge the amount owing on this booking to the customer's saved card (${cardLabel}) now?\n\nLet the customer know first.`, 'Charge'))) return;
    setCharging(true);
    try {
      const { data, error } = await supabase.functions.invoke('admin-charge-card', { body: { tenantId, appointmentId: booking.id } });
      if (error) {
        let msg = (data as any)?.error as string | undefined;
        try { msg = (await (error as any).context?.json())?.error ?? msg; } catch { /* keep */ }
        void tell(msg || error.message || 'Could not charge the card.');
        return;
      }
      const r = data as { ok: boolean; outcome: string; amount: number | null; card: string | null; error: string | null };
      const amt = r.amount != null ? `RM ${r.amount.toFixed(2)}` : 'The amount';
      if (r.ok) { setLocalPayment('paid'); void tell(`${amt} charged to ${r.card ?? 'the saved card'}.`); }
      else if (r.outcome === 'unknown') void tell(`HitPay gave no clear answer for ${amt}. Check HitPay before charging again.`);
      else if (r.outcome === 'failed') void tell(`Card declined: ${r.error ?? 'no reason given'}`);
      else void tell(`Not charged: ${r.error ?? 'nothing to charge'}`);
    } finally {
      setCharging(false);
      void qc.invalidateQueries({ queryKey: ['booking-card-charge', tenantId, booking.id] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
    }
  };

  // ── Verbatim from the web modal: package revert, status / payment change, redeem ──
/* eslint-disable */
  const revertPackageIfNeeded = async () => {
    // _pkgAppliedAmt was a per-booking query that's now consolidated into the parent's
    // snapshot (initialPkgApplied → pkgAppliedLocal). Use pkgAppliedLocal here so the
    // "previously paid by package" signal still works for refunds.
    const wasPackage = localPayment === 'package' || booking.payment_status === 'package' || pkgAppliedLocal > 0
    if (!wasPackage) return

    // Guard: check if already reverted by looking for an existing refund transaction for this booking
    const { data: existingRefund } = await supabase.from('c_coins_transactions')
      .select('id').eq('tenant_id', tenantId).eq('type', 'earned')
      .ilike('description', `%package booking%[${booking.id}]%`)
      .limit(1)
    const alreadyRefunded = (existingRefund?.length ?? 0) > 0

    const phone = (booking.customer_phone ?? '').trim().replace(/\D/g, '').slice(-8)
    if (!phone) return
    const { data: cust } = await supabase.from('customers')
      .select('id,c_coins').eq('tenant_id', tenantId)
      .ilike('phone', `%${phone}%`)
      .limit(1).maybeSingle()
    if (!cust) return

    let didSomething = false

    // 1. Revert package session count — find usage and delete (no usage = already reverted)
    const { data: pkgs } = await supabase.from('customer_packages')
      .select('id,service_id,used_sessions')
      .eq('customer_id', cust.id)
      .eq('service_id', booking.service_id)
    for (const pkg of pkgs ?? []) {
      const { data: usage } = await supabase.from('customer_package_usages')
        .select('id').eq('package_id', pkg.id)
        .eq('used_date', booking.booking_date ?? '')
        .limit(1)
      if (usage?.length) {
        await supabase.from('customer_package_usages').delete().eq('id', usage[0].id)
        await supabase.from('customer_packages')
          .update({ used_sessions: Math.max(0, (pkg.used_sessions ?? 1) - 1) })
          .eq('id', pkg.id)
        didSomething = true
        break
      }
    }

    // 2. Refund balance as points — only if not already refunded
    if (!alreadyRefunded) {
      const { data: docs } = await supabase.from('billing_documents')
        .select('id,document_type,total_amount,payment_status').eq('tenant_id', tenantId)
        .ilike('notes', `%[${booking.id}]%`).limit(1)
      const billingDoc = docs?.[0]
      if (billingDoc && (billingDoc.payment_status === 'paid' || billingDoc.payment_status === 'cash')) {
        const refundAmt = Number(billingDoc.total_amount) || 0
        if (refundAmt > 0) {
          const newBalance = Math.round(((cust.c_coins ?? 0) + refundAmt) * 100) / 100
          await supabase.from('customers').update({ c_coins: newBalance }).eq('id', cust.id)
          await supabase.from('c_coins_transactions').insert({
            tenant_id: tenantId, customer_id: cust.id,
            amount: refundAmt, type: 'earned',
            description: `Refund credit from package booking [${booking.id}]`,
          })
        }
        // The bill keeps its status/content (invoices are always kept on
        // refund) — the booking-tagged credit above is the idempotency guard
        // against matching again.
        didSomething = true
      }
    }

    if (didSomething) {
      qc.invalidateQueries({ queryKey: ['customer-packages'] })
      qc.invalidateQueries({ queryKey: ['booking-has-matching-pkg'] })
      qc.invalidateQueries({ queryKey: ['booking-pkg-applied'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      qc.invalidateQueries({ queryKey: ['coin-transactions'] })
      qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
    }
  }

  const handleStatusChange = async (s: BookingStatus) => {
    // Revert package on cancelled
    if (s === 'cancelled') await revertPackageIfNeeded()
    setLocalStatus(s)
    onStatusChange(booking.id, s)
  }
  const [detailRedeemPoints, setDetailRedeemPoints] = useState<number>(0)
  const [showRedeemInput, setShowRedeemInput] = useState(false)
  // The typed text, so "1." / "1.5" can be entered (web <input type=number> keeps it).
  const [redeemText, setRedeemText] = useState('')

  const handlePaymentChange = async (p: PaymentStatus) => {
    if (p === 'redemption' && localPayment !== 'redemption') {
      // Switching TO redemption — always show input to enter amount
      setLocalPayment(p)
      setDetailRedeemPoints(0); setRedeemText("")
      setShowRedeemInput(true)
      return
    }

    // Revert package + refund redeemed points on refund
    if (p === 'refund') {
      await revertPackageIfNeeded()

      // Refund redeemed points — only if no billing doc exists (partial redemption)
      // If billing doc exists, billingPointsOnSave handles the refund via parent's refund flow
      {
        const { data: billingDocs } = await supabase.from('billing_documents')
          .select('id').eq('tenant_id', tenantId)
          .in('payment_status', ['paid', 'cash', 'redemption'])
          .ilike('notes', `%[${booking.id}]%`)
          .limit(1)
        const hasBillingDoc = (billingDocs?.length ?? 0) > 0

        if (!hasBillingDoc) {
          // No billing doc = partial redemption, refund points directly
          // Query actual deduction from DB instead of trusting stale local state
          const phone = (booking.customer_phone ?? '').trim().replace(/\D/g, '').slice(-8)
          if (phone) {
            const { data: cust } = await supabase.from('customers')
              .select('id,c_coins').eq('tenant_id', tenantId)
              .ilike('phone', `%${phone}%`)
              .limit(1).maybeSingle()
            if (cust) {
              // Get the actual latest deduction amount from DB
              const { data: latestDeduct } = await supabase.from('c_coins_transactions')
                .select('amount').eq('customer_id', cust.id).eq('type', 'deducted')
                .ilike('description', `%[${booking.id}]%`)
                .order('created_at', { ascending: false })
                .limit(1)
              const actualRedeemed = Math.abs(latestDeduct?.[0]?.amount ?? 0)
              if (actualRedeemed > 0) {
                const newBalance = Math.round(((cust.c_coins ?? 0) + actualRedeemed) * 100) / 100
                await supabase.from('customers').update({ c_coins: newBalance }).eq('id', cust.id)
                await supabase.from('c_coins_transactions').insert({
                  tenant_id: tenantId, customer_id: cust.id,
                  amount: actualRedeemed, type: 'earned',
                  description: `Points refund from booking [${booking.id}]`,
                })
              }
            }
          }
        }
      }

      wasLocalRefund.current = true
      setPointsRedeemedOverride(0)
      setDetailRedeemPoints(0); setRedeemText("")
      setShowRedeemInput(false)
      // Delay invalidation — let parent's onPaymentChange finish marking billing as 'refund' first
      setTimeout(() => {
        qc.invalidateQueries({ queryKey: ['booking-points-redeemed', booking.id] })
        qc.invalidateQueries({ queryKey: ['booking-redeem-map'] })
      }, 1500)
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['coin-transactions'] })
    }

    // Auto-detect & tick package session when selecting "Package"
    if (p === 'package') {
      setLocalPayment(p)
      setShowRedeemInput(false)
      try {
        const phone = (booking.customer_phone ?? '').trim().replace(/\D/g, '').slice(-8)
        if (!phone || !booking.service_id) return
        const { data: cust } = await supabase.from('customers')
          .select('id').eq('tenant_id', tenantId)
          .ilike('phone', `%${phone}%`)
          .limit(1).maybeSingle()
        if (!cust) return
        const { data: pkgs } = await supabase.from('customer_packages')
          .select('id,service_id,total_sessions,used_sessions')
          .eq('customer_id', cust.id)
          .eq('service_id', booking.service_id)
        const matchPkg = (pkgs ?? []).find(p => (p.used_sessions ?? 0) < (p.total_sessions ?? 0))
        if (!matchPkg) return

        // Tick a session on the matching package
        await supabase.from('customer_package_usages').insert({
          package_id: matchPkg.id, tenant_id: tenantId,
          used_date: booking.booking_date ?? new Date().toISOString().slice(0, 10),
          is_manual: false,
        })
        await supabase.from('customer_packages')
          .update({ used_sessions: (matchPkg.used_sessions ?? 0) + 1 })
          .eq('id', matchPkg.id)
        qc.invalidateQueries({ queryKey: ['customer-packages'] })
        qc.invalidateQueries({ queryKey: ['booking-has-matching-pkg'] })
      } catch (err) {
        console.error('Package tick failed:', err)
      }
      onPaymentChange(booking.id, p)
      return
    }

    // If we're transitioning OUT of package (now paying with cash/paid for the addon balance),
    // remember the package amount so the "Package Applied" row stays visible while the new
    // billing doc is being inserted and the _pkgAppliedAmt query refetches.
    const leavingPackage = (localPayment === 'package' || booking.payment_status === 'package')
      && (p === 'cash' || p === 'paid')
    if (leavingPackage && servicePrice > 0) setPkgAppliedOverride(servicePrice)

    // Same bridging idea for the addon-outstanding selector: once we click Paid/Cash, the
    // about-to-be-inserted bill will cover what's still outstanding, so pin the new
    // expected billed total and append a synthetic bill in the snapshot cache. The
    // chunk amount excludes redeemed points (redemption bills are written with
    // total_amount = 0), the package amount (paid via package session, not money), AND
    // prior bills. Without subtracting pkgApplied, the synthetic bill for a package
    // booking's addon top-up would over-state by the package value.
    if ((p === 'paid' || p === 'cash') && totalAmount > 0) {
      const chunk = Math.max(0, totalAmount - pointsRedeemed - pkgApplied - initialBilledTotal)
      // Optimistic billed total = MONEY billed (prior bills + this cash/paid chunk), NOT
      // the full totalAmount. servicePrice reconstructs as billedTotal + pointsRedeemed +
      // pkgApplied, so seeding billedTotal with totalAmount double-adds the redeemed/package
      // portion — flashing an inflated service fee (e.g. 117 + 67 = 184 on a partial
      // redemption) until the snapshot refetches. For a plain paid booking chunk == total
      // so this is unchanged. Matches the synthetic-bill chunk pushed into the snapshot below.
      setBilledTotalOverride(initialBilledTotal + chunk)
      if (chunk > 0.001) pendingPaidBills.set(b.id, { expect: initialBilledTotal + chunk, chunk, ps: p, at: Date.now() })
      if (chunk > 0.001) {
        const base = initialBilledBreakdown ?? { paid: 0, cash: 0, redemption: 0 }
        setBilledBreakdownOverride({ ...base, [p]: base[p] + chunk })
      }
      // Push the same optimistic update into the parent's tenant-wide snapshot cache
      // so the calendar card's badge flips Unpaid → Paid/Cash in the same paint as the
      // modal updates. Appends a synthetic bill so the modal's per-bill Balance Paid
      // rows pick up the new entry with the right amount immediately.
      qc.setQueriesData<any>(
        { queryKey: ['booking-paid-snapshots', tenantId] },
        (old: any) => {
          if (!old) return old
          const prevBilled = old.billedTotal?.[booking.id] ?? 0
          const prevBreak  = old.breakdown?.[booking.id] ?? { paid: 0, cash: 0, redemption: 0 }
          const prevBills  = old.bills?.[booking.id]    ?? []
          const newBill = { id: `optimistic-${booking.id}-${prevBills.length}`, payment_status: p, total_amount: chunk }
          return {
            ...old,
            billedTotal: { ...(old.billedTotal ?? {}), [booking.id]: Math.max(prevBilled, prevBilled + chunk) },
            breakdown:   { ...(old.breakdown   ?? {}), [booking.id]: { ...prevBreak, [p]: prevBreak[p] + chunk } },
            bills:       { ...(old.bills       ?? {}), [booking.id]: chunk > 0.001 ? [...prevBills, newBill] : prevBills },
          }
        }
      )
    }

    setLocalPayment(p)
    setShowRedeemInput(false)
    onPaymentChange(booking.id, p)
  }

  const handleConfirmRedeem = async () => {
    if (detailRedeemPoints <= 0) return
    // Deduct points
    const phone = booking.customer_phone?.trim()
    if (!phone) return
    const { data: cust } = await supabase.from('customers')
      .select('id,c_coins').eq('tenant_id', tenantId)
      .ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`)
      .limit(1).maybeSingle()
    if (!cust) return
    const newBalance = Math.max(0, Math.round(((cust.c_coins ?? 0) - detailRedeemPoints) * 100) / 100)
    await supabase.from('customers').update({ c_coins: newBalance }).eq('id', cust.id)
    await supabase.from('c_coins_transactions').insert({
      tenant_id: tenantId, customer_id: cust.id,
      amount: -detailRedeemPoints, type: 'deducted',
      description: `Points redeemed for booking (${booking.booking_date ? format(new Date(booking.booking_date + 'T00:00:00'), 'MMM d, yyyy') : ''}) [${booking.id}]`,
    })
    wasLocalRefund.current = false
    setPointsRedeemedOverride(detailRedeemPoints)
    setShowRedeemInput(false)
    // Update booking payment status
    onPaymentChange(booking.id, 'redemption')
    qc.invalidateQueries({ queryKey: ['customers'] })
    qc.invalidateQueries({ queryKey: ['customer-coins'] })
    qc.invalidateQueries({ queryKey: ['customer-prefs'] })
    qc.invalidateQueries({ queryKey: ['coin-transactions'] })
    qc.invalidateQueries({ queryKey: ['booking-points-redeemed'] })
    qc.invalidateQueries({ queryKey: ['booking-redeem-map'] })
      qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
  }

/* eslint-enable */

  // web waUrl: "+1 7813309307" is already international; a bare number gets 60.
  const waUrl = (ph?: string) => {
    if (!ph) return null;
    const digits = ph.replace(/\D/g, '');
    if (ph.trim().startsWith('+')) return `https://wa.me/${digits}`;
    return `https://wa.me/${digits.startsWith('60') ? digits : `60${digits.replace(/^0/, '')}`}`;
  };
  const wa = waUrl(fullPhone);
  const address = [b.unit_number, b.address, b.postcode, b.city].filter(Boolean).join(', ');
  // web: the booking's own pin opens the map window; without one, Google Maps.
  const ba = b as any;
  const pin = ba.address_lat && ba.address_lng && Number.isFinite(Number(ba.address_lat)) && Number.isFinite(Number(ba.address_lng))
    ? { lat: Number(ba.address_lat), lng: Number(ba.address_lng) } : null;
  const mapUrl = ba.address_lat && ba.address_lng
    ? `https://www.google.com/maps?q=${ba.address_lat},${ba.address_lng}`
    : booking.address
    ? `https://www.google.com/maps/search/${encodeURIComponent(booking.address)}`
    : null;
  // Time as on the web: the company's 12h / 24h choice, and the end worked
  // out from the service's duration for this start time.
  const fmtTime = (t: string) => {
    if (!t) return '';
    const [hh, mm] = t.split(':').map(Number);
    if (((settings as any)?.time_format ?? '12h') === '24h') return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    return `${hh === 0 ? 12 : hh > 12 ? hh - 12 : hh}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`;
  };
  const bb = b as any;
  const durationMins = serviceSlotMinutes(svc, b.start_time)
    ?? bb.service_duration_minutes ?? bb.duration_minutes ?? (b.duration_hrs ? b.duration_hrs * 60 : 60);
  const endOf = (start: string, mins: number) => {
    if (!start || !mins) return '';
    const [hh, mm] = start.split(':').map(Number); const tot = hh * 60 + mm + mins;
    return fmtTime(`${String(Math.floor(tot / 60) % 24).padStart(2, '0')}:${String(tot % 60).padStart(2, '0')}`);
  };
  const timeRange = [fmtTime(b.start_time ?? ''), endOf(b.start_time ?? '', durationMins)].filter(Boolean).join(' – ');
  // Payment choices (web gate): once SETTLED (cash / paid / redemption / package)
  // the only move is Refund; unpaid / refunded keep the full list.
  const payOpts = (() => {
    const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
    const settled = localPayment === 'cash' || localPayment === 'paid' || localPayment === 'redemption' || localPayment === 'package';
    return settled
      ? [{ value: localPayment as string, label: cap(localPayment) }, { value: 'refund', label: 'Refund' }]
      : [
          { value: 'unpaid', label: 'Unpaid' }, { value: 'cash', label: 'Cash' }, { value: 'paid', label: 'Paid' },
          { value: 'redemption', label: 'Redemption' },
          ...(hasMatchingPackage || (localPayment as string) === 'package' ? [{ value: 'package', label: 'Package' }] : []),
          { value: 'refund', label: 'Refund' },
        ];
  })();
  const date = b.booking_date ? format(new Date(`${b.booking_date}T00:00:00`), 'MMMM d, yyyy') : '';

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={[d.dim, { paddingTop: insets.top + 16, paddingBottom: (kb || insets.bottom) + 16 }]}>
        {/* web Modal: a click on the backdrop closes the dialog. */}
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        <View style={d.box}>
          <View style={d.head}>
            <View style={d.headIcon}><User size={16} color={blue} strokeWidth={2} /></View>
            <Text style={d.title}>Appointment Details</Text>
            <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto' }} accessibilityLabel="Close">
              <Text style={{ fontSize: 20, lineHeight: 20, color: gray[400], paddingHorizontal: 4 }}>×</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
            <View style={d.panel}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {member && <Crown size={16} color="#facc15" strokeWidth={2} />}
                <Text style={d.name} numberOfLines={2}>{b.customer_name}</Text>
                {(custPrefs as any).c_coins != null && (
                  <View style={d.coins}>
                    <Coins size={14} color="#d97706" strokeWidth={2} />
                    <Text style={{ fontSize: 12, fontWeight: '600', color: '#d97706' }}>{Number((custPrefs as any).c_coins).toFixed(2)}</Text>
                  </View>
                )}
              </View>
              {!!b.customer_email && (
                <View style={d.row}><Mail size={14} color={gray[500]} strokeWidth={2} /><Text style={[d.rowText, { color: gray[500], flexShrink: 1 }]} numberOfLines={1}>{b.customer_email}</Text></View>
              )}
              {!!b.customer_phone && (
                <View style={d.row}>
                  <Phone size={14} color={gray[500]} strokeWidth={2} />
                  <Text style={[d.rowText, { color: gray[500] }]}>{fullPhone}</Text>
                  {!!wa && (
                    <Pressable onPress={() => Linking.openURL(wa)} style={d.wa}>
                      <MessageCircle size={12} color="#16a34a" strokeWidth={2} />
                      <Text style={{ color: '#16a34a', fontSize: 12, fontWeight: '500' }}>WhatsApp</Text>
                    </Pressable>
                  )}
                </View>
              )}
              {member && ((custPrefs as any).preferred_staff || (custPrefs as any).alternative_cleaner || (custPrefs as any).free_provide) && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {!!(custPrefs as any).preferred_staff && <Text style={d.chip}>Pref: {(custPrefs as any).preferred_staff}</Text>}
                  {!!(custPrefs as any).alternative_cleaner && <Text style={d.chip}>Alt: {(custPrefs as any).alternative_cleaner}</Text>}
                  {!!(custPrefs as any).free_provide && <Text style={d.chip}>Free: {(custPrefs as any).free_provide}</Text>}
                </View>
              )}
              {!!booking.address && (
                <View style={[d.row, { alignItems: 'flex-start' }]}>
                  <MapPin size={14} color={gray[400]} strokeWidth={2} style={{ marginTop: 2 }} />
                  <View style={{ flex: 1 }}>
                    {pin ? (
                      <Text style={d.rowText} onPress={() => setMapOpen(true)} accessibilityRole="button">{address}</Text>
                    ) : (
                      <Text style={d.rowText}>{address}</Text>
                    )}
                    {!!(b as any).address_notes && <Text style={{ fontSize: 12, color: gray[400], fontStyle: 'italic', marginTop: 2 }}>{(b as any).address_notes}</Text>}
                  </View>
                  {pin ? (
                    <Pressable onPress={() => setMapOpen(true)} hitSlop={8} accessibilityLabel="Show on map"><ExternalLink size={14} color="#60a5fa" /></Pressable>
                  ) : !!mapUrl && (
                    <Pressable onPress={() => Linking.openURL(mapUrl)} hitSlop={8}><ExternalLink size={14} color="#60a5fa" /></Pressable>
                  )}
                  {mapOpen && pin && (
                    <PlaceMap place={pin} externalUrl={mapUrl} title={[booking.unit_number, booking.address].filter(Boolean).join(', ')} onClose={() => setMapOpen(false)} />
                  )}
                </View>
              )}
            </View>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={[d.dt, { flex: 1 }]}><Text style={d.k}>DATE</Text><Text style={d.v}>{date}</Text></View>
              <View style={[d.dt, { flex: 1 }]}><Text style={d.k}>TIME</Text><Text style={d.v}>{timeRange}</Text></View>
            </View>

            <View style={d.lines}>
              <View style={d.line}>
                <Home size={16} color={gray[400]} strokeWidth={2} />
                <Text style={[d.lineName, { fontWeight: '500', color: gray[800] }]}>{b.service_name ?? 'Service'}</Text>
                <Text style={[d.linePrice, { fontWeight: '600', color: gray[800] }]}>{money(servicePrice)}</Text>
              </View>
              {lines.map((l) => (
                <View key={l.id} style={d.line}>
                  <Gift size={14} color={gray[300]} strokeWidth={2} />
                  <Text style={d.lineName}>{l.name}</Text>
                  <Text style={d.linePrice}>{money(l.price)}</Text>
                </View>
              ))}
              {/* Special Discount — shown, not silently folded into the total. */}
              {specialDiscountAmt > 0.001 && (
                <View style={d.small}>
                  <Text style={[d.smallText, { flex: 1, color: '#1f80ff', fontWeight: '500' }]}>{detailSdRate > 0 ? specialDiscountLabel(detailSdCfg) : 'Discount'}</Text>
                  <Text style={[d.smallText, { color: '#1f80ff', fontWeight: '500' }]}>− {money(specialDiscountAmt)}</Text>
                </View>
              )}
              {/* Tax row — shown when this booking carries tax */}
              {detailTax > 0.001 && (
                <View style={d.small}>
                  <Text style={[d.smallText, { flex: 1 }]}>{detailTaxMode === 'inclusive' ? `Incl. ${detailTaxName}` : detailTaxName}{detailTaxRate > 0 ? ` (${detailTaxRate}%)` : ''}</Text>
                  <Text style={d.smallText}>{money(detailTax)}</Text>
                </View>
              )}
              {/* Round-up row — separate from the tax */}
              {detailRound > 0.001 && (
                <View style={d.small}>
                  <Text style={[d.smallText, { flex: 1 }]}>Round up</Text>
                  <Text style={d.smallText}>{money(detailRound)}</Text>
                </View>
              )}
              <View style={[d.line, { backgroundColor: gray[50], borderTopColor: gray[200] }]}>
                <Text style={[d.lineName, { fontWeight: '600', color: gray[500], letterSpacing: 0.5, fontSize: 12 }]}>TOTAL</Text>
                <Text style={[d.linePrice, { fontWeight: '700', color: gray[900], fontSize: 14 }]}>{money(totalWithTax)}</Text>
              </View>
              {/* Package flow: Package Applied, then what the bills cover beyond it. */}
              {pkgApplied > 0 && (
                <Row tone="blue" label="Package Applied" value={`-${money(pkgApplied)}`} />
              )}
              {pkgApplied > 0 && localPayment === 'package' && totalAmount - pkgApplied > 0 && (
                <DueRow amount={money(totalAmount - pkgApplied)} onPaid={() => handlePaymentChange('paid')} onCash={() => handlePaymentChange('cash')} />
              )}
              {pkgApplied > 0 && totalAmount - pkgApplied > 0 && (localPayment === 'paid' || localPayment === 'cash') && (() => {
                const nonRedemptionBills = (initialBills ?? []).filter((x) => x.payment_status !== 'redemption');
                const rows = nonRedemptionBills.map((bill) => ({ id: bill.id, label: bill.payment_status === 'cash' ? 'Cash' : 'Paid', amt: bill.total_amount })).filter((r) => r.amt > 0.001);
                const settled = pkgApplied + nonRedemptionBills.reduce((t, x) => t + x.total_amount, 0);
                const effectiveSettled = Math.max(settled, billedTotalLocal + pkgApplied);
                const balanceDue = Math.max(0, totalWithTax - effectiveSettled);
                return (
                  <>
                    {rows.length > 0 ? rows.map((r) => <Row key={r.id} tone="green" label={`Balance Paid (${r.label})`} value={money(r.amt)} />)
                      : (balanceDue === 0 && <Row tone="green" label={`Balance Paid (${localPayment === 'cash' ? 'Cash' : 'Paid'})`} value={money(totalAmount - pkgApplied)} />)}
                    {balanceDue > 0.01 && <DueRow amount={money(balanceDue)} onPaid={() => handlePaymentChange('paid')} onCash={() => handlePaymentChange('cash')} />}
                  </>
                );
              })()}
              {/* Points redeemed — hidden on refund and while the redeem box is open. */}
              {pointsRedeemed > 0 && localPayment !== 'refund' && !showRedeemInput && (
                <Row tone="purple" label={`${pointsName} Redeemed`} value={`-${money(pointsRedeemed)}`} />
              )}
              {/* Paid in credit and moved somewhere cheaper: the difference went back
                  as credit (paid / cash bookings show it in their summary below). */}
              {localPayment === 'redemption' && (rescheduled?.refund ?? 0) > 0.001 && !showRedeemInput && (
                <Row tone="green" label="Returned as credit (rescheduled)" value={`-${money(rescheduled?.refund ?? 0)}`} />
              )}
              {pointsRedeemed > 0 && pointsRedeemed < totalAmount && localPayment === 'redemption' && !showRedeemInput && (
                <DueRow amount={money(totalAmount - pointsRedeemed)} onPaid={() => handlePaymentChange('paid')} onCash={() => handlePaymentChange('cash')} />
              )}
              {pkgApplied === 0 && (localPayment === 'paid' || localPayment === 'cash') && !showRedeemInput && (() => {
                const nonRedemptionBills = (initialBills ?? []).filter((x) => x.payment_status !== 'redemption');
                const rows = nonRedemptionBills.map((bill) => ({
                  id: bill.id, label: bill.payment_status === 'cash' ? 'Cash' : 'Paid', method: bill.payment_status === 'cash' ? 'cash' : 'paid', amt: bill.total_amount,
                })).filter((r) => r.amt > 0.001);
                const shownPaid = rows.filter((r) => r.method === 'paid').reduce((t, r) => t + r.amt, 0);
                const shownCash = rows.filter((r) => r.method === 'cash').reduce((t, r) => t + r.amt, 0);
                const displayRows = [...rows];
                if (effectiveBreakdown.paid - shownPaid > 0.001) displayRows.push({ id: 'floor-paid', label: 'Paid', method: 'paid', amt: effectiveBreakdown.paid - shownPaid });
                if (effectiveBreakdown.cash - shownCash > 0.001) displayRows.push({ id: 'floor-cash', label: 'Cash', method: 'cash', amt: effectiveBreakdown.cash - shownCash });
                // Credit returned when the customer moved it somewhere cheaper.
                const rsRefund = rescheduled?.refund ?? 0;
                const settled = pointsRedeemed + displayRows.reduce((t, r) => t + r.amt, 0);
                const effectiveSettled = Math.max(settled, billedTotalLocal + pointsRedeemed) - rsRefund;
                const nothingBilled = displayRows.length === 0 && billedTotalLocal <= 0 && pointsRedeemed === 0;
                const balanceDue = nothingBilled ? 0 : Math.max(0, totalWithTax - effectiveSettled);
                return (
                  <>
                    {displayRows.length > 0 ? displayRows.map((r) => <Row key={r.id} tone="green" label={`Balance Paid (${r.label})`} value={money(r.amt)} />)
                      : (pointsRedeemed === 0 && balanceDue === 0 && <Row tone="green" label={`Balance Paid (${localPayment === 'cash' ? 'Cash' : 'Paid'})`} value={money(totalWithTax)} />)}
                    {rsRefund > 0.001 && <Row tone="green" label="Returned as credit (rescheduled)" value={`-${money(rsRefund)}`} />}
                    {balanceDue > 0.01 && <DueRow amount={money(balanceDue)} onPaid={() => handlePaymentChange('paid')} onCash={() => handlePaymentChange('cash')} />}
                  </>
                );
              })()}
            </View>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={[d.sp, { flex: 1 }]}>
                <Text style={d.k}>STATUS</Text>
                {/* web: only Pending / Confirmed / Completed; like a browser <select>, a
                    value not among them (Cancelled) shows the first option. */}
                <View style={{ flexDirection: 'row' }}>
                  <Select title="Status" value={localStatus}
                    options={['pending', 'confirmed', 'completed'].map((x) => ({ value: x, label: x.charAt(0).toUpperCase() + x.slice(1) }))}
                    onChange={(v) => { void handleStatusChange(v as BookingStatus); }} />
                </View>
              </View>
              <View style={[d.sp, { flex: 1 }]}>
                <Text style={d.k}>PAYMENT</Text>
                <View style={{ flexDirection: 'row' }}>
                  <Select title="Payment" value={localPayment} options={payOpts}
                    onChange={(v) => { void handlePaymentChange(v as PaymentStatus); }} />
                </View>
                {cardInfo && (() => {
                  const cardLabel = cardInfo.card ? `${String(cardInfo.card.brand ?? 'Card').toUpperCase()} ••${cardInfo.card.last4 ?? ''}` : 'no card on file';
                  const l = cardInfo.last;
                  const amt = l?.amount_cents ? ` RM ${(l.amount_cents / 100).toFixed(2)}` : '';
                  const settledNow = localPayment !== 'unpaid' && localPayment !== 'partial';
                  if (!l && settledNow) return (
                    <Text style={[d.cardNote, { color: gray[500], backgroundColor: gray[100] }]}>
                      Saved card ({cardLabel}) won't be charged — booking is already marked {localPayment.charAt(0).toUpperCase() + localPayment.slice(1)}
                    </Text>
                  );
                  // Declined/skipped earlier, settled since: no retry (as the web, 2026-12-22).
                  if (l && settledNow && (l.status === 'failed' || l.status === 'skipped')) return (
                    <Text onPress={l.error ? () => { void tell(l.error!); } : undefined} style={[d.cardNote, { color: gray[500], backgroundColor: gray[100] }]}>
                      {l.status === 'failed' ? `Card declined${amt} earlier` : 'Card not charged earlier'} — no retry, booking is marked {localPayment.charAt(0).toUpperCase() + localPayment.slice(1)}
                    </Text>
                  );
                  const by = l?.charged_by ? ` by ${l.charged_by}` : '';
                  const line = !l ? `Saved card (${cardLabel}) — charged when the job is done`
                    : l.status === 'succeeded' ? `Charged${amt} to saved card${by}`
                    : l.status === 'pending' ? `Charging${amt} to saved card…`
                    : l.status === 'unknown' ? `Card charge${amt} unclear — check HitPay before charging again`
                    : l.status === 'skipped' ? `Not charged: ${l.error ?? 'no card'}${by ? ` (tried${by})` : ' — payment link sent'}`
                    : l.charged_by ? `Card declined${amt} — tried again${by}`
                    : l.attempt === 1 ? `Card declined${amt} — payment link sent; retried tomorrow 12:00`
                    : `Card declined again${amt} — payment link sent`;
                  const bad = l && (l.status === 'failed' || l.status === 'unknown' || l.status === 'skipped');
                  const canCharge = !!cardInfo.card && !!l && (l.status === 'failed' || l.status === 'skipped') && localStatus !== 'cancelled';
                  // web shows l.error as a hover tooltip; a phone has no hover, so a tap shows it.
                  return (
                    <>
                      <Text onPress={l?.error ? () => { void tell(l.error!); } : undefined} style={[d.cardNote, bad ? { color: '#b91c1c', backgroundColor: '#fef2f2' } : { color: '#0369a1', backgroundColor: '#f0f9ff' }]}>{line}</Text>
                      {canCharge && (
                        <Pressable disabled={charging} onPress={() => { void chargeSavedCard(cardLabel); }}
                          style={({ pressed }) => [d.chargeBtn, (pressed || charging) && { opacity: 0.6 }]}>
                          {charging ? <ActivityIndicator size="small" color={gray[700]} /> : <CreditCard size={14} color={gray[800]} />}
                          <Text style={d.chargeTxt}>{charging ? 'Charging…' : 'Charge saved card'}</Text>
                        </Pressable>
                      )}
                    </>
                  );
                })()}
              </View>
            </View>

            {showRedeemInput && localPayment === 'redemption' && custCoins > 0 && (
              <View style={d.redeem}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: '#7e22ce' }}>{pointsName} to Redeem</Text>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <TextInput
                    keyboardType="decimal-pad"
                    value={detailRedeemPoints ? (Number(redeemText) === detailRedeemPoints ? redeemText : String(detailRedeemPoints)) : (Number(redeemText) === 0 ? redeemText : '')}
                    onChangeText={(t) => { const c = t.replace(/[^\d.]/g, ''); setRedeemText(c); setDetailRedeemPoints(Math.min(Number(c) || 0, custCoins, totalAmount)); }}
                    placeholder={`Max ${Math.min(custCoins, totalAmount).toFixed(2)}`}
                    placeholderTextColor={gray[400]}
                    style={d.redeemInput}
                  />
                  <Pressable onPress={() => { const m = Math.min(custCoins, totalAmount); setDetailRedeemPoints(m); setRedeemText(String(m)); }} style={d.maxBtn}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: '#7e22ce' }}>Max</Text>
                  </Pressable>
                </View>
                <Text style={{ fontSize: 11, color: '#a855f7' }}>
                  Available: {custCoins.toFixed(2)} · After: {Math.max(0, custCoins - detailRedeemPoints).toFixed(2)}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, paddingTop: 4 }}>
                  <Pressable onPress={handleConfirmRedeem} disabled={detailRedeemPoints <= 0}
                    style={[d.btn, { flex: 1, backgroundColor: '#9333ea', opacity: detailRedeemPoints <= 0 ? 0.4 : 1 }]}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: '#fff' }}>Confirm Redeem</Text>
                  </Pressable>
                  <Pressable onPress={() => { setShowRedeemInput(false); setLocalPayment(booking.payment_status); setDetailRedeemPoints(0); setRedeemText(""); }}
                    style={[d.btn, { paddingHorizontal: 14, backgroundColor: gray[100] }]}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500] }}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            )}

            <BookingPhotos tenantId={tenantId} bookingId={booking.id} urls={(booking as any).attachment_urls} />

            <AdminChatSection tenantId={tenantId} appointmentId={booking.id} />

            {/* ── Notes (web labels and colours) ── */}
            {!!booking.notes && (
              <View style={d.note}>
                <Text style={d.noteK}>NOTES</Text>
                <Text style={d.noteV}>{booking.notes}</Text>
              </View>
            )}
            {!!(b as any).lobby_note && (
              <View style={d.note}>
                <Text style={d.noteK}>LOBBY / GUARD NOTE</Text>
                <Text style={d.noteV}>{(b as any).lobby_note}</Text>
              </View>
            )}
            {!!((b as any).admin_note || (b as any).admin_notes) && (
              <View style={[d.note, { backgroundColor: '#fefce8', borderWidth: 1, borderColor: '#fef08a' }]}>
                <Text style={[d.noteK, { color: '#ca8a04', fontWeight: '600' }]}>ADMIN NOTE (INTERNAL)</Text>
                <Text style={[d.noteV, { color: gray[700] }]}>{(b as any).admin_note || (b as any).admin_notes}</Text>
              </View>
            )}

            {/* ── Booking ID ── */}
            <View style={d.bid}>
              <Hash size={12} color={gray[400]} strokeWidth={2} />
              <Text style={{ fontSize: 11, color: gray[400], fontWeight: '500', letterSpacing: 0.5 }}>BOOKING ID</Text>
              <Text selectable style={{ fontSize: 11, color: gray[500], fontFamily: 'monospace' }}>{formatBookingId(booking.id)}</Text>
              <Pressable onPress={() => { void Clipboard.setStringAsync(formatBookingId(booking.id)); }} hitSlop={10} accessibilityLabel="Copy Booking ID">
                <Copy size={12} color={gray[300]} strokeWidth={2} />
              </Pressable>
            </View>
          </ScrollView>
          <View style={d.foot}>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Pressable onPress={onEdit} style={d.ghost} accessibilityLabel="Edit">
                <Pencil size={14} color={gray[700]} strokeWidth={2} /><Text style={d.ghostText}>Edit</Text>
              </Pressable>
              <Pressable onPress={emailDetails} style={d.ghost} disabled={mailingDetails} accessibilityLabel="Email details">
                {mailingDetails ? <ActivityIndicator size="small" color={gray[500]} /> : <Mail size={14} color={gray[700]} strokeWidth={2} />}
                <Text style={d.ghostText}>Email details</Text>
              </Pressable>
              <Pressable onPress={() => setShowTimeline(true)} style={d.ghost} accessibilityLabel="Job timeline (arrive / start / complete)">
                <Clock size={14} color={gray[700]} strokeWidth={2} />
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, marginLeft: 'auto' }}>
              <Pressable onPress={() => onDelete(booking.id)} style={d.danger}><Text style={{ fontSize: 14, color: '#fff', fontWeight: '500' }}>Delete</Text></Pressable>
              <Pressable onPress={onClose} style={d.close}><Text style={{ fontSize: 14, color: gray[700], fontWeight: '500' }}>Close</Text></Pressable>
            </View>
          </View>
        </View>
      </View>
      {showTimeline && <JobTimeline tenantId={tenantId} appointmentId={booking.id} onClose={() => setShowTimeline(false)} />}
    </Modal>
  );
}

// The web's "Job timeline": when the team arrived / started / completed and
// the drivers' legs, from booking_assignments.
function JobTimeline({ tenantId, appointmentId, onClose }: { tenantId: string; appointmentId: string; onClose: () => void }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['job-timeline', appointmentId],
    queryFn: async () => {
      const { data } = await supabase.from('booking_assignments')
        .select('kind, driver_leg, arrived_at, started_at, completed_at, team_members!booking_assignments_team_member_id_fkey(full_name)')
        .eq('tenant_id', tenantId).eq('appointment_id', appointmentId);
      return (data ?? []) as any[];
    },
    staleTime: 5_000,
  });
  const { data: is24 = false } = useQuery({
    queryKey: ['timeline-tf', tenantId],
    queryFn: async () => {
      const { data } = await supabase.from('app_settings').select('value').eq('tenant_id', tenantId).eq('id', 'time_format').maybeSingle();
      return ((((data as any)?.value as any)?.value ?? (data as any)?.value)) === '24h';
    },
    staleTime: 60_000,
  });
  const fmt = (ts?: string | null) => ts
    ? new Date(ts).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: !is24 })
    : '—';
  const team = rows.filter((r) => r.kind === 'team');
  const minOf = (list: any[], k: string) => list.map((r) => r[k]).filter(Boolean).sort()[0] ?? null;
  const maxOf = (list: any[], k: string) => { const v = list.map((r) => r[k]).filter(Boolean).sort(); return v.length ? v[v.length - 1] : null; };
  const TRow = ({ label, value, Icon, color }: { label: string; value: string; Icon: any; color?: string }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Icon size={14} color={color ?? gray[400]} strokeWidth={2} />
      <Text style={{ width: 92, fontSize: 14, color: gray[500] }}>{label}</Text>
      <Text style={{ flex: 1, fontSize: 14, color: gray[800], fontWeight: '500' }}>{value}</Text>
    </View>
  );
  const leg = (which: 'send' | 'pickup', title: string) => {
    const ds = rows.filter((r) => r.driver_leg === which);
    if (!ds.length) return null;
    const names = [...new Set(ds.map((x) => x.team_members?.full_name).filter(Boolean))].join(', ');
    return (
      <View style={{ gap: 6 }}>
        <Text style={d.th}>{title.toUpperCase()}{names ? ` · ${names}` : ''}</Text>
        <TRow Icon={Move} label="On the way" value={fmt(minOf(ds, 'started_at'))} />
        <TRow Icon={MapPin} label="Arrived" value={fmt(maxOf(ds, 'completed_at'))} />
      </View>
    );
  };
  const hasSend = rows.some((r) => r.driver_leg === 'send');
  const hasPickup = rows.some((r) => r.driver_leg === 'pickup');
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={d.pickDim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        <View style={[d.pickBox, { maxWidth: 420 }]}>
          <View style={d.head}>
            <View style={d.headIcon}><Clock size={16} color={blue} strokeWidth={2} /></View>
            <Text style={d.title}>Job timeline</Text>
            <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto' }} accessibilityLabel="Close"><Text style={{ fontSize: 20, lineHeight: 20, color: gray[400], paddingHorizontal: 4 }}>×</Text></Pressable>
          </View>
          <View style={{ padding: 16, paddingTop: 4, gap: 16 }}>
            {isLoading ? <Text style={{ fontSize: 14, color: gray[400], textAlign: 'center', paddingVertical: 20 }}>Loading…</Text> : (
              <>
                {team.length > 0 && (
                  <View style={{ gap: 6 }}>
                    <Text style={d.th}>CLEANING TEAM</Text>
                    <TRow Icon={MapPin} label="Arrived" value={fmt(minOf(team, 'arrived_at'))} />
                    <TRow Icon={Clock} label="Started" value={fmt(minOf(team, 'started_at'))} />
                    <TRow Icon={CheckCircle2} color="#10b981" label="Completed" value={fmt(maxOf(team, 'completed_at'))} />
                  </View>
                )}
                {leg('send', 'Driver — Send')}
                {leg('pickup', 'Driver — Pick-up')}
                {team.length === 0 && !hasSend && !hasPickup && (
                  <Text style={{ fontSize: 14, color: gray[400], textAlign: 'center', paddingVertical: 12 }}>No team or driver assigned to this booking yet.</Text>
                )}
              </>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const TONES = {
  green: { bar: '#10b981', bg: '#ecfdf5', fg: '#059669' },
  purple: { bar: '#a855f7', bg: '#faf5ff', fg: '#9333ea' },
  blue: { bar: '#3b82f6', bg: '#eff6ff', fg: '#2563eb' },
};
function Row({ tone, label, value }: { tone: keyof typeof TONES; label: string; value: string }) {
  const t = TONES[tone];
  return (
    <View style={[d.toneRow, { borderLeftColor: t.bar, backgroundColor: t.bg }]}>
      <Text style={{ flex: 1, fontSize: 12, fontWeight: '500', color: t.fg }}>{label}</Text>
      <Text style={{ fontSize: 12, fontWeight: '600', color: t.fg }}>{value}</Text>
    </View>
  );
}
function DueRow({ amount, onPaid, onCash }: { amount: string; onPaid: () => void; onCash: () => void }) {
  return (
    <View style={d.due}>
      <View style={{ flexDirection: 'row' }}>
        <Text style={{ flex: 1, fontSize: 12, fontWeight: '600', color: '#dc2626' }}>Balance Due</Text>
        <Text style={{ fontSize: 12, fontWeight: '700', color: '#dc2626' }}>{amount}</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={onPaid} style={[d.btn, { flex: 1, backgroundColor: '#22c55e' }]}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: '#fff' }}>Mark as Paid</Text>
        </Pressable>
        <Pressable onPress={onCash} style={[d.btn, { flex: 1, backgroundColor: '#d1fae5' }]}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: '#047857' }}>Mark as Cash</Text>
        </Pressable>
      </View>
    </View>
  );
}

const d = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 560, maxHeight: '100%', backgroundColor: '#fff', borderRadius: 20, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14 },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600', color: gray[900] },
  panel: { backgroundColor: gray[50], borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  dt: { backgroundColor: gray[50], borderRadius: 12, padding: 12, gap: 4 },
  th: { fontSize: 12, fontWeight: '600', color: gray[500], letterSpacing: 0.5 },
  name: { fontSize: 18, fontWeight: '700', color: gray[900], flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { fontSize: 14, color: gray[700] },
  wa: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: '#bbf7d0', backgroundColor: '#f0fdf4' },
  k: { fontSize: 11, fontWeight: '500', color: gray[400], letterSpacing: 0.5 },
  v: { fontSize: 14, fontWeight: '600', color: gray[800] },
  lines: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, overflow: 'hidden' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 11, borderTopWidth: 1, borderTopColor: gray[100], marginTop: -1 },
  lineName: { flex: 1, fontSize: 14, color: gray[600] },
  linePrice: { fontSize: 14, color: gray[600] },
  // Wraps Delete / Close onto a second line (right-aligned) when a 360dp phone can't fit one row.
  foot: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, columnGap: 8, justifyContent: 'space-between', alignItems: 'center', padding: 12, borderTopWidth: 1, borderTopColor: gray[100] },
  ghost: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: gray[200] },
  ghostText: { fontSize: 13, color: gray[700], fontWeight: '500' },
  danger: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: '#ef4444' },
  coins: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a' },
  chip: { fontSize: 12, color: gray[600], backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, overflow: 'hidden' },
  cardNote: { fontSize: 11, lineHeight: 15, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, overflow: 'hidden' },
  chargeBtn: { marginTop: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: gray[300], backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 7 },
  chargeTxt: { fontSize: 12, fontWeight: '600', color: gray[800] },
  close: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: gray[100] },
  small: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6 },
  smallText: { fontSize: 12, color: gray[500] },
  note: { backgroundColor: gray[50], borderRadius: 12, padding: 12 },
  noteK: { fontSize: 11, color: gray[400], fontWeight: '500', letterSpacing: 0.5, marginBottom: 6 },
  noteV: { fontSize: 14, color: gray[600], lineHeight: 21 },
  bid: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 4 },
  sp: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 12, gap: 8 },
  toneRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9, borderLeftWidth: 4, borderTopWidth: 1, borderTopColor: gray[100] },
  due: { paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderTopWidth: 1, borderTopColor: gray[100], backgroundColor: '#fef2f2' },
  btn: { paddingVertical: 8, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  redeem: { backgroundColor: '#faf5ff', borderWidth: 1, borderColor: '#e9d5ff', borderRadius: 12, padding: 12, gap: 8 },
  redeemInput: { flex: 1, borderWidth: 1, borderColor: '#e9d5ff', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, backgroundColor: '#fff', color: gray[900] },
  maxBtn: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8, backgroundColor: '#f3e8ff' },
  pickDim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center', padding: 32 },
  pickBox: { width: '100%', maxWidth: 320, backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden', paddingBottom: 6 },
});
