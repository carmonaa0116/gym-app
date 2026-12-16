import { createStore } from './store';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  tone?: 'error';
}

export const toastStore = createStore<Toast[]>([]);
let next = 1;

/** Aviso breve abajo. Con `action` (p. ej. Deshacer) dura 5 s. */
export function toast(text: string, opts: { action?: Toast['action']; tone?: Toast['tone']; ms?: number } = {}) {
  const id = next++;
  toastStore.set((s) => [...s.slice(-2), { id, text, action: opts.action, tone: opts.tone }]);
  setTimeout(() => dismissToast(id), opts.ms ?? (opts.action ? 5000 : 2600));
}

export const dismissToast = (id: number) => toastStore.set((s) => s.filter((t) => t.id !== id));
