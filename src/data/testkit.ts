/** Utilidades de prueba: base local vacía, filas completas y cliente del servidor de prueba. */
import 'fake-indexeddb/auto';
import type { Exercise, Workout, WorkoutExercise, WorkoutSet } from '../../shared/types';
import { GymDB } from './db';

let n = 0;
export const freshDb = () => new GymDB(`gym-test-${Date.now()}-${n++}`);

export const baseUrl = () => process.env.E2E_BASE_URL!;
/** Sesión del administrador de prueba (e2e/web-account.ts) */
export const cookie = () => ({ Cookie: process.env.E2E_COOKIE! });

export async function server<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(baseUrl() + path, { ...init, headers: { ...cookie(), 'Content-Type': 'application/json', ...init?.headers } });
  if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

export const exerciseRow = (id: string, over: Partial<Exercise> = {}): Exercise => ({
  id, name: id, primary_muscle: 'chest', secondary_muscles: [], tracking_type: 'weight_reps', weight_step: 2.5,
  bar_weight: null, default_rest_sec: 90, bodyweight_pct: 0, notes: null, archived_at: null, created_at: 1, updated_at: 1, ...over,
});

export const workoutRow = (id: string, local_date: string, over: Partial<Workout> = {}): Workout => ({
  id, routine_id: null, name: 'Sesión', local_date, started_at: Date.parse(`${local_date}T10:00:00Z`),
  ended_at: Date.parse(`${local_date}T11:00:00Z`), bodyweight_kg: 80, notes: null, updated_at: 1, ...over,
});

export const entryRow = (id: string, workout_id: string, exercise_id: string, position = 0): WorkoutExercise => ({
  id, workout_id, exercise_id, position, superset_group: null, rest_sec: null, notes: null, updated_at: 1,
});

export const setRow = (id: string, workout_exercise_id: string, position: number, over: Partial<WorkoutSet> = {}): WorkoutSet => ({
  id, workout_exercise_id, position, set_type: 'working', weight_kg: 60, reps: 8, duration_sec: null, rir: null,
  completed_at: 1, updated_at: 1, ...over,
});
