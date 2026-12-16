/**
 * Avisos del descanso. Safari en iPhone no tiene vibración, así que el aviso es
 * sonido + destello de pantalla. El sonido solo se permite tras un toque del usuario:
 * unlockAudio() se llama al pulsar HECHO.
 */
let ctx: AudioContext | null = null;

export function unlockAudio() {
  try {
    ctx ??= new (window.AudioContext ?? (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch { /* sin audio */ }
}

function beep(at: number, freq: number, length: number) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.6, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

export function playDone() {
  if (!ctx) return;
  const t = ctx.currentTime;
  beep(t, 880, 0.18);
  beep(t + 0.24, 880, 0.18);
  beep(t + 0.48, 1320, 0.34);
}

export function vibrate() {
  try { navigator.vibrate?.([200, 100, 200, 100, 400]); } catch { /* iOS no lo permite */ }
}

// ---- Pantalla encendida durante el entreno (iOS 18.4+ en la app de inicio) ----
let lock: WakeLockSentinel | null = null;

export async function keepAwake(on: boolean) {
  try {
    if (on && !lock && document.visibilityState === 'visible') {
      lock = (await navigator.wakeLock?.request('screen')) ?? null;
      lock?.addEventListener('release', () => { lock = null; });
    } else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch { /* no disponible */ }
}
