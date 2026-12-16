/** Sincroniza en segundo plano: al abrir, tras cada cambio, al volver la conexión y cada minuto. */
import { getApiKey } from '../lib/prefs';
import { createStore } from '../lib/store';
import { countPending, syncOnce, SyncError } from './sync';
import { onLocalWrite } from './repo';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'nokey' | 'auth' | 'error';
export interface SyncStatus {
  state: SyncState;
  pending: number;
  lastAt: number | null;
  message: string | null;
}

export const syncStatus = createStore<SyncStatus>({ state: 'idle', pending: 0, lastAt: null, message: null });

let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export async function syncNow(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  const set = (patch: Partial<SyncStatus>) => syncStatus.set((s) => ({ ...s, ...patch }));
  try {
    if (!getApiKey()) { set({ state: 'nokey', pending: await countPending(), message: null }); return; }
    set({ state: 'syncing', message: null });
    await syncOnce({ getKey: getApiKey });
    set({ state: 'idle', pending: await countPending(), lastAt: Date.now() });
  } catch (error) {
    const pending = await countPending();
    if (error instanceof SyncError) {
      const state: SyncState = error.kind === 'offline' ? 'offline' : error.kind === 'auth' ? 'auth' : error.kind === 'nokey' ? 'nokey' : 'error';
      set({ state, pending, message: error.message });
    } else {
      set({ state: 'error', pending, message: error instanceof Error ? error.message : 'Error desconocido' });
    }
  } finally {
    running = false;
    if (again) { again = false; void syncNow(); }
  }
}

/** Un poco después de cada cambio, para agrupar los toques seguidos (series, +/-) en un solo envío */
const later = () => {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), 1500);
  void countPending().then((pending) => syncStatus.set((s) => ({ ...s, pending })));
};

export function startSyncLoop(): () => void {
  const stopWrite = onLocalWrite(later);
  const onOnline = () => void syncNow();
  const onVisible = () => { if (document.visibilityState === 'visible') void syncNow(); };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  const interval = setInterval(() => { if (document.visibilityState === 'visible') void syncNow(); }, 60_000);
  void syncNow();
  return () => {
    stopWrite();
    clearTimeout(timer);
    clearInterval(interval);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
