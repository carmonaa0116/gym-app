/** Formatos en español: coma decimal, días locales y duraciones. */

export const uuid = () => crypto.randomUUID();

const pad = (n: number) => String(n).padStart(2, '0');

/** Día local del móvil como 'YYYY-MM-DD' */
export function localDay(ms: number = Date.now()): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtNum(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  return String(Math.round(n * 10 ** decimals) / 10 ** decimals).replace('.', ',');
}

/** Acepta coma o punto. Devuelve null si no es un número. */
export function parseNum(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'));
  return text.trim() === '' || Number.isNaN(n) ? null : n;
}

export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function fmtDuration(totalSeconds: number | null): string {
  if (totalSeconds === null) return '–';
  const minutes = Math.round(totalSeconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${pad(minutes % 60)}`;
}

export function fmtKg(kg: number): string {
  return kg >= 10_000 ? `${fmtNum(kg / 1000, 1)} t` : `${fmtNum(kg, 0)} kg`;
}

const dayFormat = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
const monthFormat = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const shortFormat = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });

const at = (day: string) => new Date(`${day}T12:00:00`);
export const fmtDay = (day: string) => dayFormat.format(at(day)).replace('.', '');
export const fmtMonth = (day: string) => {
  const text = monthFormat.format(at(day));
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const fmtShortDay = (day: string) => shortFormat.format(at(day)).replace('.', '');
