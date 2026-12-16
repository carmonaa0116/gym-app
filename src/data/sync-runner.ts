/** Sincroniza en segundo plano: al abrir, tras cada cambio, al volver la conexión y cada minuto. */
import { createStore } from '../lib/store';
import { identity } from './access';
import { retireLegacy } from './legacy';
import { onLocalWrite } from './repo';
import { countPending, syncOnce, SyncError } from './sync';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'noaccount' | 'auth' | 'error';
export interface SyncStatus {
  state: SyncState;
  pending: number;
  lastAt: number | null;
  message: string | null;
}

const INITIAL: SyncStatus = { state: 'idle', pending: 0, lastAt: null, message: null };
export const syncStatus = createStore<SyncStatus>(INITIAL);
export const resetSyncStatus = () => syncStatus.set(INITIAL);

const STATES = { offline: 'offline', auth: 'auth', noaccount: 'noaccount', rejected: 'error', server: 'error' } as const;

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Termina cuando está todo sincronizado o se sabe por qué no (ver syncStatus). Nunca hay dos a la vez. */
export function syncNow(): Promise<void> {
  again = true;
  running ??= (async () => {
    while (again) {
      again = false;
      await runOnce();
    }
  })().finally(() => { running = null; });
  return running;
}

async function runOnce(): Promise<void> {
  const set = (patch: Partial<SyncStatus>) => syncStatus.set((s) => ({ ...s, ...patch }));
  try {
    if (identity()) set({ state: 'syncing', message: null });
    await syncOnce({ headers: identity });
    const pending = await countPending();
    set({ state: 'idle', pending, lastAt: Date.now() });
    if (!pending) await retireLegacy();
  } catch (error) {
    const pending = await countPending().catch(() => 0);
    const message = error instanceof Error ? error.message : 'Error desconocido';
    set({ state: error instanceof SyncError ? STATES[error.kind] : 'error', pending, message });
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
