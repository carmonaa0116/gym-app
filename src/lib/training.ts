/** Reglas de entrenamiento puras: sugerencia de carga, calentamiento y discos. */
import type { SetType } from '../../shared/types';

export interface PastSet {
  set_type: SetType;
  weight_kg: number | null;
  reps: number | null;
  duration_sec: number | null;
}

export interface Suggestion {
  weight_kg: number;
  reps: number;
  /** increase: toca subir peso · repeat: mismo peso, una repetición más */
  kind: 'increase' | 'repeat';
}

/** Descanso de un ejercicio nuevo si no se ha elegido otro en Ajustes */
export const DEFAULT_REST = 90;

const clean = (n: number) => Math.round(n * 100) / 100;
const isEffective = (s: PastSet) => s.set_type === 'working' || s.set_type === 'failure';

/**
 * Doble progresión. Si todas las series efectivas llegaron al máximo del rango, sube un
 * escalón de peso y vuelve al mínimo. Si no, mismo peso y una repetición más.
 */
export function suggestNext(past: PastSet[], opts: { repMin?: number | null; repMax?: number | null; step: number }): Suggestion | null {
  const sets = past.filter((s) => isEffective(s) && s.weight_kg !== null && s.reps !== null);
  if (!sets.length) return null;

  const top = Math.max(...sets.map((s) => s.weight_kg!));
  const { repMin, repMax, step } = opts;

  if (repMax != null && sets.every((s) => s.reps! >= repMax)) {
    return { kind: 'increase', weight_kg: clean(top + step), reps: repMin ?? Math.max(1, repMax - 2) };
  }
  const worstAtTop = Math.min(...sets.filter((s) => s.weight_kg === top).map((s) => s.reps!));
  return { kind: 'repeat', weight_kg: top, reps: Math.min(worstAtTop + 1, repMax ?? Infinity) };
}

export interface SetDraft {
  set_type: SetType;
  weight_kg: number | null;
  reps: number | null;
  duration_sec: number | null;
}

/** Series con las que arranca un ejercicio: lo hecho la última vez, serie a serie. */
export function prefillSets(past: PastSet[], count: number, fallback: { reps?: number | null; duration_sec?: number | null; weight_kg?: number | null } = {}): SetDraft[] {
  const source = past.filter((s) => s.set_type !== 'warmup');
  return Array.from({ length: Math.max(1, count) }, (_, i) => {
    const from = source[i] ?? source.at(-1);
    return from
      ? { set_type: from.set_type, weight_kg: from.weight_kg, reps: from.reps, duration_sec: from.duration_sec }
      : { set_type: 'working', weight_kg: fallback.weight_kg ?? null, reps: fallback.reps ?? null, duration_sec: fallback.duration_sec ?? null };
  });
}

/** Calentamiento: 40 %, 60 % y 80 % del peso de trabajo, redondeado al escalón del ejercicio. */
export function warmupSets(workingKg: number, step: number): { weight_kg: number; reps: number }[] {
  const plan = [{ pct: 0.4, reps: 10 }, { pct: 0.6, reps: 5 }, { pct: 0.8, reps: 3 }];
  const result: { weight_kg: number; reps: number }[] = [];
  for (const { pct, reps } of plan) {
    const weight = clean(Math.max(step, Math.round((workingKg * pct) / step) * step));
    const previous = result.at(-1)?.weight_kg ?? 0;
    if (weight < workingKg && weight > previous) result.push({ weight_kg: weight, reps });
  }
  return result;
}

/** Discos por lado para un peso total. remainder > 0 si con esos discos no se llega exacto. */
export function platesPerSide(total: number, bar: number, available: number[]): { plates: number[]; remainder: number } | null {
  if (total < bar) return null;
  let side = clean((total - bar) / 2);
  const plates: number[] = [];
  for (const plate of [...available].sort((a, b) => b - a)) {
    while (side + 1e-9 >= plate) {
      plates.push(plate);
      side = clean(side - plate);
    }
  }
  return { plates, remainder: clean(side * 2) };
}

/** Colores de los discos de competición (IWF) */
export const PLATE_COLORS: Record<number, string> = {
  25: '#FF5148', 20: '#4C8DFF', 15: '#FFD23F', 10: '#3DDC84', 5: '#F5F3EE', 2.5: '#9AA0A9', 1.25: '#6B7280',
};
