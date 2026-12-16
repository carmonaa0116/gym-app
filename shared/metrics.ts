/**
 * Métricas de entrenamiento. Mismas reglas que las vistas SQL de db/schema.sql y que
 * worker/routes/analytics.ts: así la app calcula sin red y el servidor da los mismos números
 * (lo comprueba src/lib/parity.test.ts contra el Worker real).
 */
import type { ExerciseProgress, MuscleGroup, Overview, Range, VolumeStatus } from './types';

// ---------- Datos de entrada: solo las columnas que hacen falta ----------

export interface MetricsData {
  muscles: Pick<MuscleGroup, 'id' | 'name' | 'sort_order' | 'sets_maintenance' | 'sets_optimal_min' | 'sets_optimal_max'>[];
  exercises: {
    id: string;
    name: string;
    primary_muscle: string;
    tracking_type: string;
    bodyweight_pct: number;
    secondary_muscles?: { muscle_id: string; factor: number }[];
    deleted_at?: number | null;
  }[];
  workouts: {
    id: string;
    name: string;
    local_date: string;
    started_at: number;
    ended_at: number | null;
    bodyweight_kg: number | null;
    deleted_at?: number | null;
  }[];
  workoutExercises: { id: string; workout_id: string; exercise_id: string; deleted_at?: number | null }[];
  sets: {
    id: string;
    workout_exercise_id: string;
    position: number;
    set_type: string;
    weight_kg: number | null;
    reps: number | null;
    duration_sec?: number | null;
    completed_at: number | null;
    deleted_at?: number | null;
  }[];
}

// ---------- Series con su carga ----------

export interface MetricSet {
  id: string;
  workout_id: string;
  workout_exercise_id: string;
  exercise_id: string;
  local_date: string;
  started_at: number;
  position: number;
  set_type: string;
  weight_kg: number | null;
  reps: number | null;
  duration_sec: number | null;
  /** 1 si cuenta como serie efectiva ("Efectiva" y "Al fallo") */
  is_effective: 0 | 1;
  /** Peso/lastre + parte del peso corporal que mueve el ejercicio */
  load_kg: number;
  /** Carga × reps, sin calentamiento ni ejercicios por tiempo */
  tonnage_kg: number;
  /** 1RM estimado (Epley) de series efectivas de 1 a 12 reps */
  e1rm_kg: number | null;
}

export const isEffective = (setType: string): 0 | 1 => (setType === 'working' || setType === 'failure' ? 1 : 0);

/** Epley. Más de 12 repeticiones deja de ser fiable y no se calcula. */
export function epley(load: number, reps: number | null): number | null {
  if (!(load > 0) || reps === null) return null;
  if (reps === 1) return load;
  return reps >= 2 && reps <= 12 ? load * (1 + reps / 30) : null;
}

export function flattenSets(data: MetricsData): MetricSet[] {
  const workouts = new Map(data.workouts.filter((w) => !w.deleted_at).map((w) => [w.id, w]));
  const exercises = new Map(data.exercises.map((e) => [e.id, e]));
  const entries = new Map(data.workoutExercises.filter((we) => !we.deleted_at).map((we) => [we.id, we]));

  const result: MetricSet[] = [];
  for (const s of data.sets) {
    if (s.deleted_at || s.completed_at == null) continue;
    const we = entries.get(s.workout_exercise_id);
    const w = we && workouts.get(we.workout_id);
    const e = we && exercises.get(we.exercise_id);
    if (!we || !w || !e) continue;

    const effective = isEffective(s.set_type);
    const load = Math.max(0, (s.weight_kg ?? 0) + e.bodyweight_pct * (w.bodyweight_kg ?? 0));
    const timed = e.tracking_type === 'time';
    result.push({
      id: s.id,
      workout_id: w.id,
      workout_exercise_id: we.id,
      exercise_id: e.id,
      local_date: w.local_date,
      started_at: w.started_at,
      position: s.position,
      set_type: s.set_type,
      weight_kg: s.weight_kg,
      reps: s.reps,
      duration_sec: s.duration_sec ?? null,
      is_effective: effective,
      load_kg: load,
      tonnage_kg: s.set_type !== 'warmup' && !timed ? load * (s.reps ?? 0) : 0,
      e1rm_kg: effective && !timed ? epley(load, s.reps) : null,
    });
  }
  return result;
}

// ---------- Fechas ('YYYY-MM-DD', siempre días locales) ----------

export const DAY_MS = 86_400_000;
export const RANGE_DAYS: Record<Range, number> = { '7d': 7, '30d': 30, '90d': 90, all: Infinity };

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const shiftDay = (day: string, days: number) => toDay(Date.parse(day) + days * DAY_MS);

export type WeekStart = 'monday' | 'sunday';
export const parseWeekStart = (value: unknown): WeekStart => (value === 'sunday' ? 'sunday' : 'monday');
/** Primer día de la semana en la que cae `day` */
export const weekOf = (day: string, start: WeekStart = 'monday') => shiftDay(day, -((new Date(day).getUTCDay() + (start === 'sunday' ? 0 : 6)) % 7));

/** Semanas seguidas con algún entreno. La actual suma si ya has entrenado y, si no, aún no rompe la racha. */
export function weekStreak(days: string[], today: string, start: WeekStart = 'monday'): number {
  const weeks = new Set(days.map((d) => weekOf(d, start)));
  let week = weekOf(today, start);
  if (!weeks.has(week)) week = shiftDay(week, -7);
  let streak = 0;
  for (; weeks.has(week); week = shiftDay(week, -7)) streak++;
  return streak;
}

export function isDay(value: string): boolean {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  return !Number.isNaN(ms) && toDay(ms) === value;
}

export function periodFor(range: Range, today: string): { from: string; to: string } {
  return { from: range === 'all' ? '0001-01-01' : shiftDay(today, 1 - RANGE_DAYS[range]), to: today };
}

const round = (n: number, decimals = 1) => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
};

export function volumeStatus(
  weeklySets: number,
  m: Pick<MuscleGroup, 'sets_maintenance' | 'sets_optimal_min' | 'sets_optimal_max'>,
): VolumeStatus {
  if (weeklySets < m.sets_maintenance) return 'insufficient';
  if (weeklySets < m.sets_optimal_min) return 'maintenance';
  return weeklySets <= m.sets_optimal_max ? 'optimal' : 'excessive';
}

// ---------- Resumen por músculo ----------

export function computeOverview(data: MetricsData, range: Range, today: string, weekStart: WeekStart = 'monday'): Overview {
  const { from, to } = periodFor(range, today);
  const all = flattenSets(data);

  // Una fila por entreno y ejercicio, en el periodo ampliado hasta el principio de su primera semana
  const firstWeek = weekOf(from, weekStart);
  const base = new Map<string, { workout_id: string; exercise_id: string; local_date: string; week: string; sets: number; kg: number }>();
  for (const s of all) {
    if (s.local_date < firstWeek || s.local_date > to) continue;
    const key = `${s.workout_id}|${s.exercise_id}`;
    const row = base.get(key) ?? { workout_id: s.workout_id, exercise_id: s.exercise_id, local_date: s.local_date, week: weekOf(s.local_date, weekStart), sets: 0, kg: 0 };
    row.sets += s.is_effective;
    row.kg += s.tonnage_kg;
    base.set(key, row);
  }

  // Músculos de cada ejercicio: principal ×1, secundarios con su factor
  const factors = new Map<string, { muscle_id: string; factor: number; primary: boolean }[]>();
  for (const e of data.exercises) {
    factors.set(e.id, [
      { muscle_id: e.primary_muscle, factor: 1, primary: true },
      ...(e.secondary_muscles ?? []).filter((m) => m.muscle_id !== e.primary_muscle).map((m) => ({ ...m, primary: false })),
    ]);
  }

  const byWeek = new Map<string, { week: string; muscle_id: string; sets: number; kg: number }>();
  const totals = new Map<string, { sets: number; kg: number }>();
  for (const row of base.values()) {
    for (const x of factors.get(row.exercise_id) ?? []) {
      const sets = row.sets * x.factor;
      const kg = x.primary ? row.kg : 0;
      const w = byWeek.get(`${row.week}|${x.muscle_id}`) ?? { week: row.week, muscle_id: x.muscle_id, sets: 0, kg: 0 };
      w.sets += sets;
      w.kg += kg;
      byWeek.set(`${row.week}|${x.muscle_id}`, w);
      if (row.local_date >= from) {
        const t = totals.get(x.muscle_id) ?? { sets: 0, kg: 0 };
        t.sets += sets;
        t.kg += kg;
        totals.set(x.muscle_id, t);
      }
    }
  }

  // La media semanal cuenta desde el primer entreno, para no diluirla si empezaste hace poco
  const firstDay = data.workouts.filter((w) => !w.deleted_at).reduce<string | undefined>((min, w) => (min === undefined || w.local_date < min ? w.local_date : min), undefined);
  const start = (firstDay ?? to) > from ? (firstDay ?? to) : from;
  const weeks = Math.max(7, (Date.parse(to) - Date.parse(start)) / DAY_MS + 1) / 7;
  const totalSets = [...totals.values()].reduce((sum, t) => sum + t.sets, 0);

  const workoutsById = new Map(data.workouts.map((w) => [w.id, w]));
  const sessions = new Map<string, Overview['sessions'][number] & { started_at: number }>();
  for (const row of base.values()) {
    if (row.local_date < from) continue;
    const w = workoutsById.get(row.workout_id)!;
    const s = sessions.get(w.id) ?? {
      workout_id: w.id, name: w.name, local_date: w.local_date, started_at: w.started_at,
      duration_sec: w.ended_at == null ? null : Math.trunc((w.ended_at - w.started_at) / 1000), sets: 0, tonnage_kg: 0,
    };
    s.sets += row.sets;
    s.tonnage_kg += row.kg;
    sessions.set(w.id, s);
  }

  return {
    range,
    from: range === 'all' ? (firstDay ?? null) : from,
    to,
    weekly: [...byWeek.values()]
      .filter((w) => w.sets > 0 || w.kg > 0)
      .sort((a, b) => (a.week < b.week ? -1 : a.week > b.week ? 1 : a.muscle_id < b.muscle_id ? -1 : a.muscle_id > b.muscle_id ? 1 : 0))
      .map((w) => ({ week: w.week, muscle_id: w.muscle_id, sets: round(w.sets), tonnage_kg: round(w.kg) })),
    muscles: [...data.muscles].sort((a, b) => a.sort_order - b.sort_order).map((m) => {
      const t = totals.get(m.id) ?? { sets: 0, kg: 0 };
      const weeklyAvg = round(t.sets / weeks);
      return {
        muscle_id: m.id,
        name: m.name,
        sets: round(t.sets),
        tonnage_kg: round(t.kg),
        share_pct: totalSets ? round((t.sets / totalSets) * 100) : 0,
        weekly_avg: weeklyAvg,
        status: volumeStatus(weeklyAvg, m),
      };
    }),
    sessions: [...sessions.values()]
      .sort((a, b) => (a.local_date === b.local_date ? a.started_at - b.started_at : a.local_date < b.local_date ? -1 : 1))
      .map(({ started_at: _s, ...s }) => ({ ...s, tonnage_kg: round(s.tonnage_kg) })),
  };
}

// ---------- Perfil propio ----------

export interface Stats {
  workouts: number;
  streak: number;
  /** Últimos 30 días */
  tonnage_kg: number;
  records: { exercise_id: string; exercise: string; top_weight_kg: number; e1rm_kg: number | null }[];
}

export function computeStats(data: MetricsData, today: string, weekStart: WeekStart = 'monday'): Stats {
  const from = shiftDay(today, -29);
  const finished = data.workouts.filter((w) => !w.deleted_at && w.ended_at != null);
  const names = new Map(data.exercises.filter((e) => !e.deleted_at && e.tracking_type !== 'time').map((e) => [e.id, e.name]));

  let kg = 0;
  const best = new Map<string, { top: number; e1rm: number | null }>();
  for (const s of flattenSets(data)) {
    if (s.local_date >= from && s.local_date <= today) kg += s.tonnage_kg;
    if (!s.is_effective || !s.reps || s.load_kg <= 0) continue;
    const b = best.get(s.exercise_id) ?? { top: 0, e1rm: null };
    best.set(s.exercise_id, { top: Math.max(b.top, s.load_kg), e1rm: s.e1rm_kg === null ? b.e1rm : Math.max(b.e1rm ?? 0, s.e1rm_kg) });
  }
  return {
    workouts: finished.length,
    streak: weekStreak(finished.map((w) => w.local_date), today, weekStart),
    tonnage_kg: round(kg),
    records: [...best].filter(([id]) => names.has(id))
      .map(([id, b]) => ({ exercise_id: id, exercise: names.get(id)!, top_weight_kg: round(b.top, 2), e1rm_kg: b.e1rm === null ? null : round(b.e1rm) }))
      .sort((a, b) => a.exercise.localeCompare(b.exercise, 'es')),
  };
}

// ---------- Progresión de un ejercicio ----------

export function computeProgress(data: MetricsData, exerciseId: string, range: Range, today: string): ExerciseProgress | null {
  const exercise = data.exercises.find((e) => e.id === exerciseId);
  if (!exercise) return null;
  const { from, to } = periodFor(range, today);

  const sessions = new Map<string, { workout_id: string; local_date: string; started_at: number; top: number | null; e1rm: number | null; kg: number; sets: number }>();
  for (const s of flattenSets(data)) {
    if (s.exercise_id !== exerciseId || s.local_date < from || s.local_date > to) continue;
    const p = sessions.get(s.workout_id) ?? { workout_id: s.workout_id, local_date: s.local_date, started_at: s.started_at, top: null, e1rm: null, kg: 0, sets: 0 };
    if (s.is_effective && (p.top === null || s.load_kg > p.top)) p.top = s.load_kg;
    if (s.e1rm_kg !== null && (p.e1rm === null || s.e1rm_kg > p.e1rm)) p.e1rm = s.e1rm_kg;
    p.kg += s.tonnage_kg;
    p.sets += s.is_effective;
    sessions.set(s.workout_id, p);
  }

  const points = [...sessions.values()]
    .filter((p) => p.sets > 0)
    .sort((a, b) => (a.local_date === b.local_date ? a.started_at - b.started_at : a.local_date < b.local_date ? -1 : 1))
    .map((p) => ({
      workout_id: p.workout_id,
      local_date: p.local_date,
      top_weight_kg: round(p.top ?? 0, 2),
      e1rm_kg: p.e1rm === null ? null : round(p.e1rm),
      tonnage_kg: round(p.kg),
      sets: p.sets,
    }));

  const best = (key: 'top_weight_kg' | 'e1rm_kg') =>
    points.reduce<number | null>((max, p) => (p[key] !== null && (max === null || p[key]! > max) ? p[key] : max), null);

  return { exercise_id: exerciseId, name: exercise.name, points, best: { top_weight_kg: best('top_weight_kg'), e1rm_kg: best('e1rm_kg') } };
}
