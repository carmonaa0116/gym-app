/** Lecturas reactivas: cada hook se actualiza solo cuando cambian los datos. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import type { Exercise, MuscleGroup, Routine, RoutineExercise, Workout, WorkoutExercise, WorkoutSet } from '../../shared/types';
import type { MetricsData } from '../../shared/metrics';
import { db } from './db';
import { activeWorkoutQuery } from './actions';

const alive = <T extends { deleted_at?: number | null }>(rows: T[] | undefined) => (rows ?? []).filter((r) => !r.deleted_at);

export const useMuscles = (): MuscleGroup[] => useLiveQuery(() => db.muscle_groups.toArray().then((r) => r.sort((a, b) => a.sort_order - b.sort_order)), []) ?? [];

export function useExercises(opts: { archived?: boolean } = {}): Exercise[] {
  const rows = useLiveQuery(() => db.exercises.toArray(), []);
  return useMemo(() => alive(rows).filter((e) => (opts.archived ? true : !e.archived_at)).sort((a, b) => a.name.localeCompare(b.name, 'es')), [rows, opts.archived]);
}

export const useExercise = (id: string | undefined) => useLiveQuery(() => (id ? db.exercises.get(id) : undefined), [id]);

export function useRoutines(): Routine[] {
  const rows = useLiveQuery(() => db.routines.toArray(), []);
  return useMemo(() => alive(rows).sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at), [rows]);
}

/**
 * Una rutina con sus ejercicios, leídos a la vez. undefined = aún leyendo. Por separado, el editor
 * podía abrirse con el nombre y sin los ejercicios, y al guardar se perdían.
 */
export const useRoutineDoc = (id: string | undefined): { routine: Routine; lines: RoutineExercise[] } | undefined =>
  useLiveQuery(async () => {
    const routine = id ? await db.routines.get(id) : undefined;
    if (!routine) return undefined;
    const lines = alive(await db.routine_exercises.where('routine_id').equals(routine.id).toArray()).sort((a, b) => a.position - b.position);
    return { routine, lines };
  }, [id]);

export const useAllRoutineLines = (): RoutineExercise[] => {
  const rows = useLiveQuery(() => db.routine_exercises.toArray(), []);
  return useMemo(() => alive(rows), [rows]);
};

export const useActiveWorkout = (): Workout | undefined | null => useLiveQuery(() => activeWorkoutQuery().then((w) => w ?? null), [], undefined);

export interface EntryWithSets { entry: WorkoutExercise; sets: WorkoutSet[] }

/** Ejercicios de un entreno con sus series, en orden */
export function useWorkoutEntries(workoutId: string | undefined): EntryWithSets[] | undefined {
  const rows = useLiveQuery(async () => {
    if (!workoutId) return [];
    const entries = alive(await db.workout_exercises.where('workout_id').equals(workoutId).toArray()).sort((a, b) => a.position - b.position);
    return Promise.all(entries.map(async (entry) => ({
      entry,
      sets: alive(await db.sets.where('workout_exercise_id').equals(entry.id).toArray()).sort((a, b) => a.position - b.position),
    })));
  }, [workoutId]);
  return rows;
}

export const useWorkout = (id: string | undefined) => useLiveQuery(() => (id ? db.workouts.get(id) : undefined), [id]);

export function useFinishedWorkouts(): Workout[] {
  const rows = useLiveQuery(() => db.workouts.orderBy('started_at').reverse().toArray(), []);
  return useMemo(() => alive(rows).filter((w) => w.ended_at != null), [rows]);
}

export function useSetting<T>(key: string, fallback: T): T {
  const row = useLiveQuery(() => db.settings.get(key), [key]);
  return useMemo(() => {
    try { return row ? (JSON.parse(row.value) as T) : fallback; } catch { return fallback; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row]);
}

/** Todo lo necesario para calcular las métricas sin red. Se recalcula al cambiar cualquier serie. */
export function useMetricsData(): MetricsData | undefined {
  return useLiveQuery(async () => {
    const [muscles, exercises, workouts, workoutExercises, sets] = await Promise.all([
      db.muscle_groups.toArray(), db.exercises.toArray(), db.workouts.toArray(), db.workout_exercises.toArray(), db.sets.toArray(),
    ]);
    return { muscles, exercises, workouts, workoutExercises, sets };
  }, []);
}
