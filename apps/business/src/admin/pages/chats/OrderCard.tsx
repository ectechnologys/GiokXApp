// A cart the customer sent from the business's WhatsApp catalogue — the web's
// components/chat/OrderCard.tsx: the first product's picture, the item count,
// the estimated total, and "View received cart" for the list.
import { Image } from 'expo-image';
import { ShoppingCart, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cw } from '@/components/chatUi';

export type WaOrderItem = { id: string; qty: number; price: number | null; currency: string; name?: string; image_url?: string };
export type WaOrder = {
  catalog_id?: string; items: WaOrderItem[]; currency: string
  total: number | null; count: number; text?: string; lookup?: string
};

const money = (n: number, cur: string) => `${cur} ${n.toFixed(2)}`.trim();
const itemName = (i: WaOrderItem) => i.name || (i.id ? `Item ${i.id}` : 'Item');

function Thumb({ src, size }: { src?: string; size: number }) {
  const [ok, setOk] = useState(true);
  return src && ok ? (
    <Image source={{ uri: src }} onError={() => setOk(false)} contentFit="cover"
      style={{ width: size, height: size, borderRadius: 6, backgroundColor: 'rgba(0,0,0,0.08)' }} />
  ) : (
    <View style={{ width: size, height: size, borderRadius: 6, backgroundColor: 'rgba(0,0,0,0.08)', alignItems: 'center', justifyContent: 'center' }}>
      <ShoppingCart size={size * 0.4} color="rgba(0,0,0,0.5)" strokeWidth={2} />
    </View>
  );
}

export function OrderCard({ order, mine, onLookup }: { order: WaOrder; mine: boolean; onLookup?: () => void }) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    if (!order.lookup && onLookup && !asked.current) { asked.current = true; onLookup(); }
  }, [order.lookup, onLookup]);
  const items = Array.isArray(order.items) ? order.items : [];
  const cover = items.find(i => i.image_url)?.image_url;
  const fg = mine ? '#fff' : cw.text;
  return (
    <View style={{ minWidth: 230, marginBottom: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 2 }}>
        <Thumb src={cover} size={64} />
        <View style={{ flexShrink: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ShoppingCart size={16} color={fg} strokeWidth={2.2} />
            <Text style={{ fontSize: 15, fontWeight: '500', color: fg }}>{order.count} item{order.count === 1 ? '' : 's'}</Text>
          </View>
          {order.total != null && (
            <Text style={{ fontSize: 12.5, opacity: 0.75, marginTop: 2, color: fg }}>{money(order.total, order.currency)} (estimated total)</Text>
          )}
        </View>
      </View>
      {!!order.text && <Text style={{ fontSize: 13, marginTop: 6, color: fg }}>{order.text}</Text>}
      <Pressable onPress={() => setOpen(true)} style={[s.view, { borderTopColor: mine ? 'rgba(255,255,255,0.25)' : cw.line }]}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: mine ? '#fff' : cw.accent, textAlign: 'center' }}>View received cart</Text>
      </Pressable>
      {open && (
        <Modal transparent visible animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
          <Pressable style={s.dim} onPress={() => setOpen(false)}>
            <Pressable style={s.sheet} onPress={() => {}}>
              <View style={s.head}>
                <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: cw.text }}>Received cart</Text>
                <Pressable onPress={() => setOpen(false)} accessibilityLabel="Close" hitSlop={8}><X size={20} color={cw.sub} strokeWidth={2.2} /></Pressable>
              </View>
              <ScrollView style={{ paddingHorizontal: 16 }}>
                {items.map((i, n) => (
                  <View key={`${i.id}-${n}`} style={[s.item, n < items.length - 1 && { borderBottomWidth: 1, borderBottomColor: cw.line }]}>
                    <Thumb src={i.image_url} size={52} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: cw.text }}>{itemName(i)}</Text>
                      <Text style={{ fontSize: 12.5, marginTop: 2, color: cw.sub }}>
                        Quantity {i.qty}{i.price != null ? ` · ${money(i.price, i.currency || order.currency)} each` : ''}
                      </Text>
                    </View>
                    {i.price != null && <Text style={{ fontSize: 14, fontWeight: '500', color: cw.text }}>{money(i.qty * i.price, i.currency || order.currency)}</Text>}
                  </View>
                ))}
              </ScrollView>
              <View style={[s.foot, { paddingBottom: Math.max(12, insets.bottom) }]}>
                {order.total != null && (
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 15, fontWeight: '600', color: cw.text }}>Estimated total</Text>
                    <Text style={{ fontSize: 15, fontWeight: '600', color: cw.text }}>{money(order.total, order.currency)}</Text>
                  </View>
                )}
                <Text style={{ fontSize: 12, marginTop: 4, color: cw.sub }}>
                  {order.count} item{order.count === 1 ? '' : 's'} · prices as shown in your WhatsApp catalogue
                </Text>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  view: { marginTop: 8, paddingTop: 8, borderTopWidth: 1 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 400, maxHeight: '80%', backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: cw.line },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  foot: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: cw.line },
});
