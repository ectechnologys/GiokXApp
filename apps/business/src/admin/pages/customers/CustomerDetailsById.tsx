// Customer Details opened from a chat: tapping the name or picture at the top
// of a WhatsApp, website enquiry or booking chat. Same as the web
// (CustomersPage findCustomerId / CustomerDetailsDialog, AdminChatInbox
// useOpenCustomer).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { tell } from '../../dialogs';
import { supabase } from '../../supabase';
import { phoneKey } from '../../web/customersExtra';
import type { Customer } from '../../web/types';
import { CustomerDetailModal } from './CustomerDetailModal';

/** The customer a chat is about: its linked customer, else the booking's,
 *  else the one whose number matches (dial code + national digits, phoneKey).
 *  null when no customer account has it. */
export async function findCustomerId(tenantId: string, { customerId, bookingId, phone }: {
  customerId?: string | null; bookingId?: string | null; phone?: string | null;
}): Promise<string | null> {
  if (customerId) return customerId;
  if (bookingId) {
    const { data } = await supabase.from('bookings').select('customer_id, customer_phone').eq('id', bookingId).eq('tenant_id', tenantId).maybeSingle();
    if (data?.customer_id) return data.customer_id as string;
    phone = phone || (data?.customer_phone as string | null);
  }
  const want = phoneKey(phone);
  if (!want) return null;
  const { data } = await supabase.from('customers').select('id, phone, phone_country_code')
    .eq('tenant_id', tenantId).ilike('phone', `%${want.slice(-6)}`).limit(50);
  return (data ?? []).find((c: any) => phoneKey(c.phone, c.phone_country_code) === want)?.id ?? null;
}

/** Customer Details by id — the Customers page's dialog. The row is a
 *  ['customers', …] query so the dialog's saves refresh it. */
export function CustomerDetailsDialog({ tenantId, customerId, onClose }: { tenantId: string; customerId: string; onClose: () => void }) {
  const [id, setId] = useState(customerId);
  const { data: customer } = useQuery({
    queryKey: ['customers', 'one', tenantId, id],
    queryFn: async () => {
      const { data, error } = await supabase.from('customers').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Customer | null;
    },
  });
  if (!customer) return null;
  return <CustomerDetailModal key={id} customer={customer} tenantId={tenantId} onClose={onClose} onOpenCustomer={setId} />;
}

/** Tap handler + dialog for a chat header. Resolved on tap. */
export function useOpenCustomer(tenantId: string) {
  const [custId, setCustId] = useState<string | null>(null);
  const open = async (who: { customerId?: string | null; bookingId?: string | null; phone?: string | null }) => {
    const id = await findCustomerId(tenantId, who);
    if (id) setCustId(id);
    else void tell('No customer account has this number yet.');
  };
  const dialog = custId ? <CustomerDetailsDialog tenantId={tenantId} customerId={custId} onClose={() => setCustId(null)} /> : null;
  return { open, dialog };
}
