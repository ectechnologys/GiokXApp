// The booking chat inside the booking details window — the web's
// <AdminChatSection tenantId appointmentId /> (pages/AppointmentsPage.tsx,
// default look): a bordered box titled "Chat" holding the conversation,
// 288 high (web h-72). Same chat as the Chats page's booking chat
// (./BookingChat in its compact form); nothing is shown when customer chat is
// switched off for the business.
import { MessageCircle } from 'lucide-react-native';
import { DarkChat } from '../../theme/dark';
import { Text, View } from 'react-native';

import { useSettings } from '../../web/data';
import { BookingChat } from './BookingChat';

function AdminChatSectionInner({ tenantId, appointmentId, height = 288 }: {
  tenantId: string
  appointmentId: string
  /** The conversation's height (web: 288). */
  height?: number
}) {
  const { data: settings, isSuccess } = useSettings(tenantId);
  // Hidden while unknown and when customer chat is off (web: enabled === false → null).
  if (!isSuccess || (settings as any)?.chat_enabled !== true) return null;
  return <ChatBox tenantId={tenantId} appointmentId={appointmentId} height={height} />;
}

function ChatBox({ tenantId, appointmentId, height }: { tenantId: string; appointmentId: string; height: number }) {
  const chat = <BookingChat key={appointmentId} tenantId={tenantId} appointmentId={appointmentId} compact />;
  return (
    <View style={{ borderWidth: 1, borderColor: '#f3f4f6', borderRadius: 12, overflow: 'hidden' }}>
      <View style={{ paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#f9fafb', borderBottomWidth: 1, borderBottomColor: '#f3f4f6', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <MessageCircle size={16} color="#9ca3af" strokeWidth={2} />
        <Text style={{ fontSize: 14, fontWeight: '500', color: '#374151' }}>Chat</Text>
      </View>
      <View style={{ height }}>{chat}</View>
    </View>
  );
}


/** In the dashboard's dark mode the Chats workspace uses its own dark palette
 *  (web ChatWorkspace theme={dark ? 'dark' : 'light'}). */
export function AdminChatSection(props: Parameters<typeof AdminChatSectionInner>[0]) {
  return <DarkChat><AdminChatSectionInner {...props} /></DarkChat>;
}
