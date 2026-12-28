export interface Tenant {
  id: string
  name: string
  subdomain: string
  status: 'active' | 'inactive'
  created_at: string
}

export interface AdminUser {
  id: string
  tenant_id: string
  email: string
  name: string
  phone?: string
  role: 'super_admin' | 'admin'
  created_at: string
}

export interface ServiceTimeSlot {
  id: string
  service_id: string
  tenant_id?: string
  available_time: string
  duration_minutes: number
  price: number
  member_price?: number
  max_bookings: number
  created_at?: string
}

export interface Service {
  id: string
  tenant_id: string
  name: string
  description?: string
  /** Chinese name / description, shown to customers while 中文 is on. */
  name_zh?: string
  description_zh?: string
  duration_minutes: number
  price: number
  visible: boolean
  is_active?: boolean
  buffer_time_minutes: number
  calendar_color: string
  pax: number
  working_hours_start?: string
  working_hours_end?: string
  created_at: string
  service_time_slots?: ServiceTimeSlot[]
}

export interface Addon {
  id: string
  tenant_id: string
  name: string
  name_ms?: string
  name_zh?: string
  description?: string
  /** Chinese description, shown to customers while 中文 is on. */
  description_zh?: string
  price: number
  /** When on, members with a valid membership on the booking date pay
   *  `member_price` for this add-on instead of `price` (0 = free of charge).
   *  Only meaningful while the tenant's Membership Features are enabled. */
  is_member_special?: boolean
  member_price?: number
  is_visible: boolean
  allow_quantity: boolean
  created_at: string
  addon_service_assignments?: { service_id: string }[]
}

export interface CustomerAddress {
  id: string
  unit_number: string
  city: string
  postcode: string
  address: string
  lat: number | null
  lng: number | null
  lobby_note: string
}

export interface Customer {
  id: string
  tenant_id: string
  name: string
  email?: string
  phone?: string
  phone_country_code?: string
  /** Canonical E.164 form (e.g. "+60129775955"). Populated for every row
   *  written by the customer-auth edge function; nullable on very old rows
   *  predating the column add. Used as the source of truth for display
   *  formatting and the sign-in phone lookup. */
  phone_e164?: string
  unit_number?: string
  address?: string
  postcode?: string
  city?: string
  lat?: number
  lng?: number
  lobby_note?: string
  addresses?: CustomerAddress[]
  is_member?: boolean
  /** Gets the tenant's Special Discount (Settings → Bookings) on their
   *  bookings. Off by default; set per customer from the customer list. */
  has_special_discount?: boolean
  /** Per-customer override of the Special Discount figure. NULL = tenant
   *  default. Only meaningful while has_special_discount is on. */
  special_discount_value?: number | null
  special_discount_type?: 'amount' | 'percentage' | null
  special_discount_applies_to?: 'total' | 'services' | 'addons' | null
  is_restricted?: boolean
  restricted_from?: string
  restricted_release?: string
  c_coins: number
  c_coins_start?: string
  c_coins_expires?: string
  preferred_staff?: string
  alternative_cleaner?: string
  free_provide?: string
  status: 'active' | 'suspended'
  notes?: string
  /** Public URL of the customer's profile photo (customer-avatars bucket),
   *  set by the customer-avatar function. NULL = show initials. */
  avatar_url?: string | null
  created_at: string
}

export interface CoinTransaction {
  id: string
  tenant_id: string
  customer_id: string
  amount: number
  type: 'earned' | 'deducted' | 'adjusted' | 'redeemed'
  description?: string
  reason?: string
  created_at: string
}

export interface PackageUsage {
  id: string
  package_id: string
  tenant_id: string
  used_date?: string
  used_at?: string
  booking_id?: string
  is_manual: boolean
  created_at: string
}

export interface CustomerPackage {
  id: string
  tenant_id: string
  customer_id: string
  service_id?: string
  service_name: string
  total_sessions: number
  used_sessions: number
  created_at: string
  usages?: PackageUsage[]
}

export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled'
export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'cash' | 'redemption' | 'refund' | 'package'

export interface Booking {
  id: string
  tenant_id: string
  customer_id?: string
  customer_name: string
  customer_email?: string
  customer_phone?: string
  service_id: string
  service_name: string
  service_price: number
  booking_date: string
  start_hour?: number
  duration_hrs?: number
  start_time: string
  end_time: string
  status: BookingStatus
  payment_status: PaymentStatus
  total_amount: number
  unit_number?: string
  address?: string
  postcode?: string
  city?: string
  lat?: number
  lng?: number
  notes?: string
  lobby_note?: string
  admin_note?: string
  created_at: string
  addons?: BookingAddon[]
  assigned_staff?: AssignedStaff[]
  /** Manual column order in the Day view among bookings sharing the same start time
   *  (drag-to-rearrange in the Team & Driver feature). NULL/0 = greedy fallback. */
  display_order?: number | null
  /** Frozen "was the customer a member for this booking" snapshot, stamped at
   *  creation. Prefer this over recomputing from the customer's current window
   *  so a later membership change can't rewrite a landed booking's crown/price.
   *  NULL on legacy/guest rows → fall back to the live isMemberOnDate check. */
  member_at_booking?: boolean | null
}

export interface BookingAddon {
  id: string
  booking_id: string
  addon_id: string
  addon_name: string
  price: number
}

export interface AssignedStaff {
  id: string
  booking_id: string
  staff_id: string
  staff_name: string
  role: 'primary' | 'alternate' | 'driver'
}

// Mirrors the real team_members / staff_members columns (role is the team_role enum).
export interface StaffMember {
  id: string
  tenant_id: string
  /** Short display name / NICKNAME — shown on job cards, chat, and assignment
   *  lists everywhere in the app. Required (it's the display key). */
  full_name: string
  /** Optional full / legal name, captured in Settings alongside the nickname. */
  legal_name?: string
  phone?: string
  email?: string
  role: 'cleaner' | 'driver'
  is_active: boolean
  position?: string
  /** Plaintext login PIN the member uses on the /staff dashboard (existing column). */
  login_pin?: string
  /** Senior / junior rank. Cleaners only — it exists to pair a senior with a
   *  junior on 2-cleaner jobs. Defaults to 'senior' in the database, so the
   *  pairing rule stays inert until someone is marked junior. */
  seniority?: 'senior' | 'junior'
  /** Free-form ID / IC / employee number — shown under the name. */
  ic_number?: string
  /** Vehicle / plate number — only captured for drivers (Role = Driver). */
  vehicle_number?: string
  /** Last day she works, YYYY-MM-DD, when she has handed in notice. On later
   *  dates she is not part of the team (booking slots, auto-assign); the night
   *  after, a job turns her account off. null/absent = not leaving. */
  last_working_date?: string | null
  /** Their own profile photo (staff-avatar), or null: initials show. Set by
   *  the staff member; admin can only remove it (Edit staff). */
  avatar_url?: string | null
  created_at: string
}

export type AssignmentKind = 'team' | 'driver'
export type DriverLeg = 'send' | 'pickup'
export type JobStatus = 'pending' | 'on_the_way' | 'arrived' | 'in_progress' | 'done'

// One row per assigned team member / driver-leg on a booking (booking_assignments table).
export interface BookingAssignment {
  id: string
  tenant_id: string
  appointment_id: string
  team_member_id: string
  kind: AssignmentKind
  driver_leg?: DriverLeg | null
  /** For kind='team' rows: which pickup driver collects this member (set when >1 pickup driver). */
  pickup_driver_id?: string | null
  /** For kind='team' rows: which send driver drops this member off (set when >1 send driver). */
  send_driver_id?: string | null
  job_status: JobStatus
  created_at: string
}

export interface Invoice {
  id: string
  tenant_id: string
  number: string
  customer_id?: string
  customer_name: string
  date: string
  status: 'draft' | 'sent'
  payment_status: PaymentStatus
  total: number
  items?: InvoiceItem[]
  created_at: string
}

export interface InvoiceItem {
  id: string
  invoice_id: string
  description: string
  quantity: number
  unit_price: number
  amount: number
}

export interface CashBill {
  id: string
  tenant_id: string
  number: string
  customer_name: string
  date: string
  status: 'draft' | 'sent'
  payment_status: PaymentStatus
  total: number
  created_at: string
}

export interface Quotation {
  id: string
  tenant_id: string
  number: string
  customer_name: string
  date: string
  status: 'draft' | 'sent'
  total: number
  created_at: string
}

export interface PaymentVoucher {
  id: string
  tenant_id: string
  number: string
  payee_name: string
  date: string
  status: 'draft' | 'sent'
  payment_status: PaymentStatus
  total: number
  created_at: string
}

export interface WorkingHours {
  id: string
  tenant_id: string
  day_of_week: number // 0=Sun, 1=Mon...6=Sat
  is_active: boolean
  start_time: string
  end_time: string
}

export interface SalarySlipItem {
  type: 'earning' | 'deduction'
  description: string
  amount: number
}

export interface SalarySlip {
  id: string
  tenant_id: string
  number: string
  employee_name: string
  position?: string
  date: string
  status: 'draft' | 'sent'
  total: number
  items?: SalarySlipItem[]
  notes?: string
  created_at: string
}

export interface BillingLineItem {
  description: string
  quantity: number
  unit_price: number
  amount: number
}

export type PDFTemplate = 'classic' | 'modern' | 'compact' | 'professional' | 'stripe'

/** Billing / PDF configuration stored in app_settings as pdf_template_config */
export interface PDFTemplateConfig {
  template: PDFTemplate
  document_label?: 'invoice' | 'receipt'
  // Layout toggles
  show_logo?: boolean
  show_company_details?: boolean
  show_notes?: boolean
  show_payment_history?: boolean
  show_payment_info?: boolean
  show_tax_ids?: boolean
  show_social_details?: boolean
  // Theming
  header_color?: string   // hex  e.g. "#2980b3"
  logo_size?: number      // percentage e.g. 100
  // Payment info block
  bank_account_info?: string
  payment_qr_code_url?: string
  // Notes fallback
  default_notes?: string
  // Document number format (per doc type)
  number_format?: {
    [docType: string]: {
      prefix?: string
      separator?: '' | '-' | '/'        // between prefix+year and sequence
      padding?: number                   // zero-pad digits, e.g. 4 → 0001
      include_year?: boolean
      year_format?: 'full' | 'short' | 'short-k'   // 2026 | 26 | 2K26
    }
  }
}

export interface TenantSettings {
  id: string
  tenant_id: string
  /** The name the business trades under ("Chiam's Cleaning"), used wherever
   *  the business speaks as itself — staff team chat first. company_name stays
   *  the registered name on invoices. */
  business_name?: string
  company_name?: string
  company_logo_url?: string
  registration_number?: string
  company_address?: string
  about?: string
  contact_number?: string
  email?: string
  website?: string
  tin?: string
  sst?: string
  facebook?: string
  instagram?: string
  tiktok?: string
  currency: string
  time_format: '12h' | '24h'
  timezone: string
  require_signin_booking: boolean
  /** Customer-facing login method shown on /customer-login. Defaults to OTP. */
  customer_login_method?: 'otp' | 'password'
  /** Default ISO country code used when the customer enters a local phone
   *  without an international prefix. e.g. 'MY' → 60. Defaults to MY. */
  customer_phone_country?: string
  invoice_prefix: string
  cashbill_prefix: string
  quotation_prefix: string
  voucher_prefix: string
  salary_prefix?: string
  tax_rate: number
  pdf_template?: PDFTemplate
  pdf_template_config?: PDFTemplateConfig
  enable_membership: boolean
  /** How many "Member special" add-ons a member gets at the member price:
   *  'all' = every member-special add-on they pick; 'single' = only one (the
   *  first member-special they pick), the rest charged standard. Default 'all'. */
  member_special_addon_mode?: 'single' | 'all'
  membership_valid_days: number
  /** Customer self-signup/extend: when on, customers can buy/renew membership
   *  on /account (needs payment enabled). `membership_fee` is the RM charged. */
  membership_selfservice_enabled?: boolean
  membership_fee?: number
  /** Days before expiry at which the "Extend membership" button and the
   *  "your membership ends in N days" banner appear on the customer's
   *  profile. Default 30. */
  membership_extend_before_days?: number
  /** Free-text member benefits (one per line) shown in the customer's
   *  sign-up / extend dialog. */
  membership_benefits?: string
  member_booking_window_days: number
  guest_booking_window_days: number
  allow_booking_on_holidays: boolean
  points_display_name: string
  earning_percentage: number
  restricted_period_days: number
  restricted_notice_message: string
  restricted_booking_limit_days: number
  /** Restricted customers must pay at checkout: no "Charge my saved card after the job". */
  restricted_pay_now_only?: boolean
  /** A declined automatic payment stops counting after this many days (0 = never). */
  restricted_decline_reset_days?: number
  /** Restrict a customer automatically at this many declines (0 = off). */
  restricted_auto_after_declines?: number
  coins_per_rm: number
  redemption_rate: number
  drag_snap_minutes: 30 | 60
  calendar_slot_minutes: 30 | 60
  /** First hour shown in the day/week time grid (0–23). Defaults to 0 (12 AM). */
  calendar_start_hour: number
  /** Last hour shown in the day/week time grid (1–24, exclusive end). Defaults to 24. */
  calendar_end_hour: number
  /** Master toggle for the Team & Driver assignment feature (calendar Day view + staff dashboard). */
  team_driver_enabled?: boolean
  /** How many days ahead a staff member may see their assigned jobs on the
   *  staff dashboard. 0 or unset means no limit. Past jobs are unaffected. */
  staff_job_window_days?: number
  /** How many hours before a booking starts the customer may see who is
   *  coming — the "Assigned crew" on their appointment card. 0 or unset means
   *  as soon as the crew is assigned. Enforced server-side (get-bookings
   *  omits the crew until then), so nothing on the customer's page can show
   *  it early. */
  crew_reveal_hours?: number
  /** Members see their crew the moment it is assigned, whatever
   *  crew_reveal_hours says. Membership is as it stood when the booking was
   *  made (the frozen member_at_booking), so a lapsed membership does not
   *  take a name away that was already shown. */
  crew_reveal_member_bypass?: boolean
  /** Hide the partner the system added when a customer chose who comes
   *  (default true; customer-auth + customer-chat withhold her). */
  crew_hide_partner?: boolean
  /** Kill switch: when true the customer booking flow stops taking NEW
   *  bookings. Everything already booked is untouched, and the admin can
   *  still create bookings by hand — this closes the public door only. */
  bookings_paused?: boolean
  /** First date customers may self-book (YYYY-MM-DD); '' / absent = no
   *  limit. Admin bookings ignore it. */
  customer_booking_from?: string | null
  /** Give each new customer booking its crew on arrival. Unset means ON —
   *  auto-assignment shipped before the switch existed. */
  auto_assign_enabled?: boolean
  /** Smart auto-confirm of a customer's own unpaid booking (Settings →
   *  Bookings). Unset means off. */
  auto_confirm_enabled?: boolean
  /** Only when a crew was assigned (Team & Driver on). Unset means on. */
  auto_confirm_need_crew?: boolean
  /** Only customers with at least one completed job. Unset means off. */
  auto_confirm_returning_only?: boolean
  /** The booking must start at least this many hours ahead. 0 = any time. */
  auto_confirm_min_hours?: number
  /** On a 2-cleaner job, prefer a senior paired with a junior. A preference,
   *  not a rule: two seniors next, two juniors last, but a crew is always
   *  assigned. Unset means off. */
  pair_senior_junior?: boolean
  /** Which slot engine judges availability and crews. 'v1' = the classic
   *  arrangement-table engine; unset or 'v2' = the smart engine. */
  slot_engine?: 'v1' | 'v2'
  /** Most solo cleaners on 1-maid jobs per day. Empty = no limit. */
  crew_limit_solo?: number | ''
  /** Most pairs on 2-maid jobs per day. Empty = no limit. */
  crew_limit_pairs?: number | ''
  /** Lets customers pick a named cleaner at the time step of the booking
   *  flow. Needs team_driver_enabled — without a crew there is nobody to
   *  pick, and nothing would be assigned. */
  maid_picker_enabled?: boolean
  /** Who the cleaner choice is offered to: everyone, or only customers whose
   *  membership covers the booking date. Unset means everyone. */
  maid_picker_audience?: 'all' | 'members'
  /** Per-tenant code staff enter (with their PIN) to log into the /staff dashboard. */
  staff_access_code?: string
  /** When true, bookings must be paid via HitPay before an appointment is written. */
  payment_enabled?: boolean
  /** Saved cards: customers may pick "Charge my saved card after the job". */
  payment_saved_cards_enabled?: boolean
  /** HitPay API key (server-side use only). */
  payment_hitpay_api_key?: string
  /** HitPay HMAC salt for webhook verification. */
  payment_hitpay_webhook_salt?: string
  /** 'sandbox' hits sandbox.hit-pay.com; 'live' hits api.hit-pay.com. */
  payment_hitpay_mode?: 'sandbox' | 'live'
  /** ISO currency code. Defaults to tenant `currency`. */
  payment_currency?: string
  /** Let signed-in customers redeem their points balance at checkout —
   *  balance pays the remainder via HitPay; a fully covered booking is
   *  confirmed without a payment step. */
  payment_points_redemption_enabled?: boolean
  /** Redemption in whole amounts only (37.00, not 37.45); a balance that
   *  covers the whole bill may still pay it exactly. */
  payment_points_redeem_whole?: boolean
  /** Customers can buy points ("reload") from /account via HitPay. */
  points_reload_enabled?: boolean
  /** Reload packages: pay `amount`, receive `amount + bonus` in points. */
  points_reload_tiers?: Array<{ amount: number; bonus: number }>
  /** Allow free-form reload amounts (no bonus) alongside the packages. */
  points_reload_custom_enabled?: boolean
  /** Minimum RM for a custom reload amount. */
  points_reload_custom_min?: number
  /** Who receives reload package bonuses. Default 'both'. */
  points_reload_bonus_eligibility?: 'both' | 'member' | 'non_member'
  /** Customers can book several dates (up to 10) in one checkout. */
  booking_multi_enabled?: boolean
  /** When a booking is deleted / marked refund, still credit the points
   *  back but LEAVE the linked invoice's status untouched (don't flip it to
   *  "refund"). Default false = flip to refund as before. */
  booking_keep_invoice_on_refund?: boolean
  /** Charge a cancellation fee when a customer self-cancels close to the
   *  booking time. Default false = free cancellation any time. */
  booking_cancel_fee_enabled?: boolean
  /** Cancellations made within this many hours of the booking incur the fee.
   *  Cancellations earlier than this remain free. Default 24. */
  booking_cancel_fee_hours?: number
  /** The cancellation fee amount in RM applied inside the window. Default 0. */
  booking_cancel_fee_amount?: number
  /** Customers may reschedule their own booking once (2026-12-23). Default false. */
  booking_reschedule_enabled?: boolean
  /** …up to this many hours before the start. Default 24; 0 = up to the start. */
  booking_reschedule_hours?: number
  /** IANA timezone the tenant's booking wall-clock times are in. Used to
   *  resolve appointment_date + appointment_time to a real instant when
   *  measuring the cancellation window. Default 'Asia/Kuala_Lumpur'. */
  booking_timezone?: string
  /** Enable the customer↔staff chat on a booking (opens when an allowed-role
   *  assignment is arrived/in-progress, read-only once done). Default false. */
  /** Settings → Bookings → Special Discount. A per-customer favour: only
   *  customers flagged with `has_special_discount` receive it. Frozen onto each
   *  booking as it is created, so changing these later never rewrites the price
   *  of a booking that already happened. */
  special_discount_enabled?: boolean
  special_discount_type?: 'amount' | 'percentage'
  special_discount_value?: number
  /** What the discount comes off. Default 'total' (services + add-ons). */
  special_discount_applies_to?: 'total' | 'services' | 'addons'
  chat_enabled?: boolean
  /** Settings → General → Customer Race. Off by default: a tenant that has
   *  never asked for it must not suddenly block its sign-up form. */
  race_enabled?: boolean
  /** EN | 中文 switch on the customer pages (default on). */
  customer_chinese_enabled?: boolean
  /** Settings → General → Customer Email (src/lib/emailRequirement.ts).
   *  Unset = 'optional'. */
  customer_email_requirement?: 'optional' | 'warn' | 'required'
  /** Settings → WABA → Quick replies. The saved answers behind the "/" menu
   *  in the admin chat composer. */
  quick_replies?: { id: string; shortcut: string; text: string; images?: string[]; image_url?: string }[]
  /** Settings → Team → Late job alerts. Absent = ON: the alerts shipped before
   *  the toggle, so an unset value must keep meaning enabled. */
  job_alert_start?: boolean
  job_alert_finish?: boolean
  /** Pick-up drivers (GiokX Business app): the team has tapped Complete. */
  job_alert_pickup?: boolean
  /** Settings → Team: team members hear the pick-up driver arrive (after Complete). */
  job_alert_driver_arrived?: boolean
  /** Settings → Team → Complete button wait. Absent = on, 60 minutes (the
   *  lock shipped fixed at an hour). */
  complete_lock_enabled?: boolean
  arrive_photo_enabled?: boolean
  complete_lock_minutes?: number
  /** Which staff roles may chat with the customer: 'team' (cleaners), 'driver',
   *  or 'both'. Default 'both'. */
  chat_mode?: 'team' | 'driver' | 'both'
  /** How many minutes before the booking start the chat opens early. 0 = only
   *  when staff engage. Default 0. */
  chat_open_before_min?: number
  /** When the chat closes (stops being sendable / leaves admin "Active"):
   *  'on_complete' (when staff mark the job done), 'after_end_3h' (3h after the
   *  booking's scheduled end), or 'end_of_day' (midnight of the service day).
   *  The two time modes are schedule-driven and ignore the Done tap. Default
   *  'on_complete'. */
  chat_close_mode?: 'on_complete' | 'after_end_3h' | 'end_of_day'
  /** Display name the admin/office appears as in the chat. Default 'Support'. */
  chat_admin_label?: string
}
