// Ported verbatim from the website's lib/emailRequirement.ts.
// Settings → General → Customer Email. How hard a NEW customer is pushed to
// give an email, on the customer sign-up form and on the admin New Booking
// form when the phone matches no existing customer.
//
//   optional — no prompt (the behaviour before this setting existed)
//   warn     — a blank email gets a warning; pressing the button again
//              continues without one
//   required — no account is created without a valid email
//
// Stored as app_settings row `customer_email_requirement`. Unset = optional,
// so a tenant that never touches it keeps the form it already had.
// supabase/functions/customer-auth mirrors these values; keep the two in step.

export type EmailRequirement = 'optional' | 'warn' | 'required'

export const EMAIL_REQUIREMENTS: { key: EmailRequirement; title: string; sub: string }[] = [
  { key: 'optional', title: 'Optional', sub: 'Email can be left blank. No prompt.' },
  { key: 'warn',     title: 'Warn if blank', sub: 'A blank email shows a warning. Pressing the button again continues without one.' },
  { key: 'required', title: 'Required', sub: 'A new account cannot be created without a valid email.' },
]

export const emailRequirement = (v: unknown): EmailRequirement =>
  v === 'warn' || v === 'required' ? v : 'optional'
