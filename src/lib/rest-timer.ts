import { useEffect, useState, useSyncExternalStore } from 'react';
import { playDone, unlockAudio, vibrate } from './alerts';
import { loadRest, saveRest, type RestState } from './prefs';
import { createStore } from './store';

/** El descanso se guarda con su hora de fin: sobrevive a cerrar la app o bloquear el móvil. */
export const restStore = createStore<RestState | null>(loadRest());
export const flashStore = createStore(0);

export function startRest(seconds: number, label: string) {
  unlockAudio();
  const rest = { endsAt: Date.now() + seconds * 1000, total: seconds, label };
  saveRest(rest);
  restStore.set(rest);
}

export function adjustRest(deltaSeconds: number) {
  const rest = restStore.get();
  if (!rest) return;
  const next = { ...rest, endsAt: rest.endsAt + deltaSeconds * 1000, total: Math.max(5, rest.total + deltaSeconds), fired: false };
  saveRest(next);
  restStore.set(next);
}

export function stopRest() {
  saveRest(null);
  restStore.set(null);
}

/** Avisa una sola vez, aunque la pantalla estuviera bloqueada cuando terminó. */
function fire(rest: RestState) {
  const next = { ...rest, fired: true };
  saveRest(next);
  restStore.set(next);
  // Si terminó hace mucho (móvil bloqueado), no tiene sentido sonar: solo si fue hace menos de 20 s
  if (Date.now() - rest.endsAt < 20_000) {
    playDone();
    vibrate();
    flashStore.set(flashStore.get() + 1);
  }
}

/** Segundos restantes (puede ser 0) o null si no hay descanso. Se actualiza 4 veces por segundo. */
export function useRest() {
  const rest = useSyncExternalStore(restStore.subscribe, restStore.get);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!rest) return;
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [rest?.endsAt]);

  useEffect(() => {
    if (rest && !rest.fired && now >= rest.endsAt) fire(rest);
  }, [now, rest]);

  if (!rest) return null;
  return { ...rest, remaining: Math.max(0, Math.ceil((rest.endsAt - now) / 1000)), done: now >= rest.endsAt };
}
