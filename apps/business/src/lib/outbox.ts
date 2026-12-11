// Status taps made with no signal (lifts, car parks, basements) wait here and
// are sent every 15 s, and whenever the schedule loads, with the time the tap
// was actually made. Kept in secure storage so a closed app doesn't lose them.
import * as SecureStore from 'expo-secure-store';

export interface Pending { assignmentId: string; status: string; at: string }
const KEY = 'giokx.business.outbox';

let items: Pending[] = [];
let loaded = false;
const listeners = new Set<() => void>();

async function load() {
  if (loaded) return;
  loaded = true;
  try { items = JSON.parse((await SecureStore.getItemAsync(KEY)) || '[]'); } catch { items = []; }
}
async function persist() {
  await SecureStore.setItemAsync(KEY, JSON.stringify(items)).catch(() => {});
  listeners.forEach((l) => l());
}

export async function queue(p: Pending) {
  await load();
  items = [...items.filter((x) => !(x.assignmentId === p.assignmentId && x.status === p.status)), p];
  await persist();
}

export async function pending(): Promise<Pending[]> {
  await load();
  return items;
}

export async function remove(p: Pending) {
  items = items.filter((x) => x !== p && !(x.assignmentId === p.assignmentId && x.status === p.status));
  await persist();
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
