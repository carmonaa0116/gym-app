import { createStore } from './store';

export type Tab = 'train' | 'routines' | 'history' | 'analytics' | 'group';

/** Pantallas que se abren encima de las pestañas */
export type Overlay =
  | { kind: 'routine'; id?: string }
  | { kind: 'exercise'; id?: string }
  | { kind: 'workout'; id: string }
  | { kind: 'settings' }
  | { kind: 'account' }
  | { kind: 'profile' }
  | { kind: 'friend'; username: string }
  | { kind: 'auth'; view: 'login' | 'claim' };

export const tabStore = createStore<Tab>('train');
export const overlayStore = createStore<Overlay[]>([]);

export const openOverlay = (o: Overlay) => overlayStore.set((s) => [...s, o]);
export const closeAllOverlays = () => overlayStore.set([]);
export const closeOverlay = () => overlayStore.set((s) => s.slice(0, -1));
export const goTab = (tab: Tab) => {
  overlayStore.set([]);
  tabStore.set(tab);
};
