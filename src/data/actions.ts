/** Todo lo que cambia datos: empezar un entreno, anotar series, guardar rutinas… */
import type { Exercise, Routine, RoutineExercise, SetType, Workout, WorkoutExercise, WorkoutSet } from '../../shared/types';
import type { SharedExercise, SharedRoutine } from '../../shared/group';
import { localDay, uuid } from '../lib/format';
import { prefillSets, type PastSet } from '../lib/training';
import { db as defaultDb, type GymDB } from './db';
import { restore, softDelete, updateRows, writeRows } from './repo';
import { STARTER_EXERCISES, starterId } from './starter';

const live = <T extends { deleted_at?: number | null }>(rows: T[]) => rows.filter((r) => !r.deleted_at);

// ---------- Arranque ----------

const DEFAULT_MUSCLES: [string, string][] = [
  ['chest', 'Pecho'], ['back', 'Espalda'], ['shoulders', 'Hombro'], ['biceps', 'Bíceps'], ['triceps', 'Tríceps'],
  ['quads', 'Cuádriceps'], ['hamstrings', 'Isquios'], ['glutes', 'Glúteo'], ['calves', 'Gemelo'], ['core', 'Core'],
];

/** Mismos grupos y ajustes que el servidor (updated_at 0): la app funciona antes de la primera sincronización. */
export async function ensureDefaults(db: GymDB = defaultDb) {
  if ((await db.muscle_groups.count()) === 0) {
    await db.muscle_groups.bulkPut(DEFAULT_MUSCLES.map(([id, name], i) => ({
      id, name, sort_order: i + 1, sets_maintenance: 6, sets_optimal_min: 10, sets_optimal_max: 20, updated_at: 0, dirty: 0 as const,
    })));
  }
  const have = new Set((await db.settings.toArray()).map((s) => s.key));
  const defaults = [['plates', '[25,20,15,10,5,2.5,1.25]'], ['week_start', '"monday"']].filter(([k]) => !have.has(k!));
  if (defaults.length) await db.settings.bulkPut(defaults.map(([key, value]) => ({ key: key!, value: value!, updated_at: 0, dirty: 0 as const })));
}

export async function loadStarterExercises(db: GymDB = defaultDb): Promise<number> {
  const now = Date.now();
  const existing = new Set((await db.exercises.toArray()).map((e) => e.id));
  const rows: Exercise[] = STARTER_EXERCISES.filter((e) => !existing.has(starterId(e.name))).map((e) => ({
    id: starterId(e.name), name: e.name, primary_muscle: e.primary_muscle, secondary_muscles: e.secondary_muscles,
    tracking_type: e.tracking_type ?? 'weight_reps', weight_step: e.weight_step ?? 2.5, bar_weight: e.bar_weight ?? null,
    default_rest_sec: e.default_rest_sec ?? 90, bodyweight_pct: e.bodyweight_pct ?? 0, notes: null, archived_at: null, created_at: now, updated_at: now,
  }));
  await writeRows({ exercises: rows }, db);
  return rows.length;
}

// ---------- Historial de un ejercicio ----------

/** Series de la última sesión (anterior) en la que se hizo este ejercicio. */
export async function lastSession(exerciseId: string, excludeWorkoutId: string | null, db: GymDB = defaultDb): Promise<{ date: string; sets: PastSet[] } | null> {
  const entries = live(await db.workout_exercises.where('exercise_id').equals(exerciseId).toArray()).filter((e) => e.workout_id !== excludeWorkoutId);
  if (!entries.length) return null;
  const workouts = new Map(live(await db.workouts.bulkGet([...new Set(entries.map((e) => e.workout_id))]).then((r) => r.filter((w): w is NonNullable<typeof w> => !!w))).map((w) => [w.id, w]));
  const ordered = entries.filter((e) => workouts.has(e.workout_id)).sort((a, b) => workouts.get(b.workout_id)!.started_at - workouts.get(a.workout_id)!.started_at);
  for (const entry of ordered) {
    const sets = live(await db.sets.where('workout_exercise_id').equals(entry.id).toArray())
      .filter((s) => s.completed_at != null).sort((a, b) => a.position - b.position);
    if (sets.length) return { date: workouts.get(entry.workout_id)!.local_date, sets };
  }
  return null;
}

// ---------- Entreno en curso ----------

export const activeWorkoutQuery = (db: GymDB = defaultDb) =>
  db.workouts.orderBy('started_at').reverse().filter((w) => w.ended_at == null && !w.deleted_at).first();

async function bodyweightNow(db: GymDB): Promise<number | null> {
  const row = await db.settings.get('bodyweight_kg');
  try { return row ? (JSON.parse(row.value) as number | null) : null; } catch { return null; }
}

/** Crea una fila de entreno con las series de la última vez ya rellenadas. */
async function buildEntry(db: GymDB, workoutId: string, exercise: Exercise, position: number, plan?: Pick<RoutineExercise, 'target_sets' | 'rep_min' | 'rep_max' | 'rest_sec' | 'superset_group'>) {
  const last = await lastSession(exercise.id, workoutId, db);
  const timed = exercise.tracking_type === 'time';
  const count = plan?.target_sets ?? last?.sets.filter((s) => s.set_type !== 'warmup').length ?? 3;
  const drafts = prefillSets(last?.sets ?? [], count || 3, { reps: timed ? null : plan?.rep_min ?? null, duration_sec: timed ? 30 : null, weight_kg: exercise.tracking_type === 'weight_reps' ? exercise.bar_weight : null });
  const entry: WorkoutExercise = {
    id: uuid(), workout_id: workoutId, exercise_id: exercise.id, position, superset_group: plan?.superset_group ?? null,
    rest_sec: plan?.rest_sec ?? null, notes: null, updated_at: 0,
  };
  const sets: WorkoutSet[] = drafts.map((d, i) => ({
    id: uuid(), workout_exercise_id: entry.id, position: i, set_type: d.set_type === 'warmup' ? 'working' : d.set_type,
    weight_kg: d.weight_kg, reps: timed ? null : d.reps, duration_sec: timed ? d.duration_sec ?? 30 : null, rir: null, completed_at: null, updated_at: 0,
  }));
  return { entry, sets };
}

export async function startWorkout(opts: { routineId?: string | null; name?: string }, db: GymDB = defaultDb): Promise<string> {
  const now = Date.now();
  const routine = opts.routineId ? await db.routines.get(opts.routineId) : undefined;
  const workout: Workout = {
    id: uuid(), routine_id: routine?.id ?? null, name: routine?.name ?? opts.name ?? 'Entreno libre', local_date: localDay(now),
    started_at: now, ended_at: null, bodyweight_kg: await bodyweightNow(db), notes: null, updated_at: now,
  };
  const entries: WorkoutExercise[] = [];
  const sets: WorkoutSet[] = [];
  if (routine) {
    const plan = live(await db.routine_exercises.where('routine_id').equals(routine.id).toArray()).sort((a, b) => a.position - b.position);
    for (const p of plan) {
      const exercise = await db.exercises.get(p.exercise_id);
      if (!exercise || exercise.deleted_at) continue;
      const built = await buildEntry(db, workout.id, exercise, entries.length, p);
      entries.push(built.entry);
      sets.push(...built.sets);
    }
  }
  await writeRows({ workouts: [workout], workout_exercises: entries, sets }, db);
  return workout.id;
}

export async function addExerciseToWorkout(workoutId: string, exerciseId: string, db: GymDB = defaultDb) {
  const exercise = await db.exercises.get(exerciseId);
  if (!exercise) return;
  const position = live(await db.workout_exercises.where('workout_id').equals(workoutId).toArray()).length;
  const { entry, sets } = await buildEntry(db, workoutId, exercise, position);
  await writeRows({ workout_exercises: [entry], sets }, db);
}

/** Cambia un ejercicio por otro conservando el hueco (máquina ocupada). Las series sin hacer se rehacen. */
export async function swapExercise(entryId: string, exerciseId: string, db: GymDB = defaultDb) {
  const entry = await db.workout_exercises.get(entryId);
  const exercise = await db.exercises.get(exerciseId);
  if (!entry || !exercise) return;
  const old = live(await db.sets.where('workout_exercise_id').equals(entryId).toArray());
  const { entry: fresh, sets } = await buildEntry(db, entry.workout_id, exercise, entry.position);
  await writeRows({ workout_exercises: [{ ...fresh, superset_group: entry.superset_group, rest_sec: entry.rest_sec }], sets }, db);
  await softDelete('sets', old.map((s) => s.id), db);
  await softDelete('workout_exercises', [entryId], db);
}

/** "Hacer luego": manda el ejercicio al final de la lista. */
export async function moveToEnd(workoutId: string, entryId: string, db: GymDB = defaultDb) {
  const entries = live(await db.workout_exercises.where('workout_id').equals(workoutId).toArray()).sort((a, b) => a.position - b.position);
  const order = [...entries.filter((e) => e.id !== entryId), ...entries.filter((e) => e.id === entryId)];
  const was = new Map(entries.map((e) => [e.id, e.position]));
  await writeRows({ workout_exercises: order.map((e, i) => ({ ...e, position: i })).filter((e) => was.get(e.id) !== e.position) }, db);
}

export const updateSet = (id: string, change: Partial<WorkoutSet>, db: GymDB = defaultDb) => updateRows('sets', [id], change, db);

export async function addSet(entryId: string, db: GymDB = defaultDb) {
  const sets = live(await db.sets.where('workout_exercise_id').equals(entryId).toArray()).sort((a, b) => a.position - b.position);
  const last = sets.at(-1);
  await writeRows({ sets: [{
    id: uuid(), workout_exercise_id: entryId, position: (last?.position ?? -1) + 1, set_type: last?.set_type === 'warmup' ? 'working' : last?.set_type ?? 'working',
    weight_kg: last?.weight_kg ?? null, reps: last?.reps ?? null, duration_sec: last?.duration_sec ?? null, rir: null, completed_at: null, updated_at: 0,
  }] }, db);
}

export async function addWarmups(entryId: string, warmups: { weight_kg: number; reps: number }[], db: GymDB = defaultDb) {
  const sets = live(await db.sets.where('workout_exercise_id').equals(entryId).toArray()).sort((a, b) => a.position - b.position);
  const shifted = sets.map((s) => ({ ...s, position: s.position + warmups.length }));
  const created: WorkoutSet[] = warmups.map((w, i) => ({
    id: uuid(), workout_exercise_id: entryId, position: i, set_type: 'warmup' as SetType, weight_kg: w.weight_kg, reps: w.reps,
    duration_sec: null, rir: null, completed_at: null, updated_at: 0,
  }));
  await writeRows({ sets: [...shifted, ...created] }, db);
}

export const removeSet = (id: string, db: GymDB = defaultDb) => softDelete('sets', [id], db);
export const unremoveSet = (id: string, db: GymDB = defaultDb) => restore('sets', [id], db);

export async function removeEntry(entryId: string, db: GymDB = defaultDb) {
  const sets = live(await db.sets.where('workout_exercise_id').equals(entryId).toArray());
  await softDelete('sets', sets.map((s) => s.id), db);
  await softDelete('workout_exercises', [entryId], db);
  return async () => {
    await restore('workout_exercises', [entryId], db);
    await restore('sets', sets.map((s) => s.id), db);
  };
}

/** Termina el entreno: las series sin hacer se descartan. Sin ninguna serie hecha, se descarta el entreno. */
export async function finishWorkout(workoutId: string, db: GymDB = defaultDb): Promise<'saved' | 'empty'> {
  const entries = live(await db.workout_exercises.where('workout_id').equals(workoutId).toArray());
  const sets = live((await Promise.all(entries.map((e) => db.sets.where('workout_exercise_id').equals(e.id).toArray()))).flat());
  const done = sets.filter((s) => s.completed_at != null);
  if (!done.length) {
    await discardWorkout(workoutId, db);
    return 'empty';
  }
  await softDelete('sets', sets.filter((s) => s.completed_at == null).map((s) => s.id), db);
  const keep = new Set(done.map((s) => s.workout_exercise_id));
  await softDelete('workout_exercises', entries.filter((e) => !keep.has(e.id)).map((e) => e.id), db);
  await updateRows('workouts', [workoutId], { ended_at: Date.now() }, db);
  return 'saved';
}

export async function discardWorkout(workoutId: string, db: GymDB = defaultDb) {
  const entries = live(await db.workout_exercises.where('workout_id').equals(workoutId).toArray());
  const sets = live((await Promise.all(entries.map((e) => db.sets.where('workout_exercise_id').equals(e.id).toArray()))).flat());
  await softDelete('sets', sets.map((s) => s.id), db);
  await softDelete('workout_exercises', entries.map((e) => e.id), db);
  await softDelete('workouts', [workoutId], db);
  return async () => {
    await restore('workouts', [workoutId], db);
    await restore('workout_exercises', entries.map((e) => e.id), db);
    await restore('sets', sets.map((s) => s.id), db);
  };
}

// ---------- Ejercicios ----------

export type ExerciseInput = Omit<Exercise, 'id' | 'created_at' | 'updated_at' | 'synced_at' | 'deleted_at' | 'archived_at'> & { id?: string };

export async function saveExercise(input: ExerciseInput, db: GymDB = defaultDb): Promise<string> {
  const previous = input.id ? await db.exercises.get(input.id) : undefined;
  const id = input.id ?? uuid();
  await writeRows({ exercises: [{ ...previous, ...input, id, archived_at: previous?.archived_at ?? null, created_at: previous?.created_at ?? Date.now(), updated_at: 0 }] }, db);
  return id;
}

export const setExerciseArchived = (id: string, archived: boolean, db: GymDB = defaultDb) =>
  updateRows('exercises', [id], { archived_at: archived ? Date.now() : null }, db);

// ---------- Rutinas ----------

export interface RoutineInput {
  id?: string;
  name: string;
  notes: string | null;
  exercises: Pick<RoutineExercise, 'exercise_id' | 'target_sets' | 'rep_min' | 'rep_max' | 'target_rir' | 'rest_sec' | 'superset_group' | 'notes'>[];
}

export async function saveRoutine(input: RoutineInput, db: GymDB = defaultDb): Promise<string> {
  const id = input.id ?? uuid();
  const previous = input.id ? await db.routines.get(id) : undefined;
  const count = await db.routines.count();
  const routine: Routine = { ...previous, id, name: input.name.trim() || 'Rutina', notes: input.notes, sort_order: previous?.sort_order ?? count, archived_at: previous?.archived_at ?? null, created_at: previous?.created_at ?? Date.now(), updated_at: 0 };

  // Las líneas se conservan por posición para no inventar identificadores nuevos en cada guardado
  const old = live(await db.routine_exercises.where('routine_id').equals(id).toArray()).sort((a, b) => a.position - b.position);
  const rows: RoutineExercise[] = input.exercises.map((e, i) => ({ ...e, id: old[i]?.id ?? uuid(), routine_id: id, position: i, updated_at: 0 }));
  await writeRows({ routines: [routine], routine_exercises: rows }, db);
  await softDelete('routine_exercises', old.slice(rows.length).map((r) => r.id), db);
  return id;
}

export async function duplicateRoutine(id: string, db: GymDB = defaultDb): Promise<string | null> {
  const source = await db.routines.get(id);
  if (!source) return null;
  const lines = live(await db.routine_exercises.where('routine_id').equals(id).toArray()).sort((a, b) => a.position - b.position);
  return saveRoutine({ name: `${source.name} (copia)`, notes: source.notes, exercises: lines }, db);
}

const sameName = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/**
 * Copia en mi cuenta la rutina de un amigo. Desde ahí es mía: lo que él cambie no me afecta.
 * Usa mis ejercicios si ya los tengo (por nombre o, si lo he renombrado, por id) y crea los que falten.
 */
export async function copySharedRoutine(source: SharedRoutine, owner: string, db: GymDB = defaultDb): Promise<{ id: string; created: number }> {
  const all = await db.exercises.toArray();
  const mine = live(all).sort((a, b) => Number(!!a.archived_at) - Number(!!b.archived_at)); // antes los que uso
  const created = new Map<string, Exercise>();

  const find = (e: SharedExercise): string => {
    const own = mine.find((m) => sameName(m.name) === sameName(e.name))
      ?? mine.find((m) => m.id === e.id && m.primary_muscle === e.primary_muscle && m.tracking_type === e.tracking_type);
    if (own) return own.id;
    const added = created.get(e.id);
    if (added) return added.id;
    const now = Date.now();
    // Los ejercicios básicos conservan su id: si luego cargo la lista, no se duplican
    const id = e.id.startsWith('base-') && !all.some((m) => m.id === e.id) ? e.id : uuid();
    created.set(e.id, { ...e, id, notes: null, archived_at: null, created_at: now, updated_at: now });
    return id;
  };

  const exercises = source.exercises.map(({ exercise, ...line }) => ({ ...line, exercise_id: find(exercise), notes: null }));
  if (created.size) await writeRows({ exercises: [...created.values()] }, db);
  const taken = live(await db.routines.toArray()).some((r) => sameName(r.name) === sameName(source.name));
  const id = await saveRoutine({ name: taken ? `${source.name} (de ${owner})` : source.name, notes: null, exercises }, db);
  return { id, created: created.size };
}

export const setRoutineArchived = (id: string, archived: boolean, db: GymDB = defaultDb) =>
  updateRows('routines', [id], { archived_at: archived ? Date.now() : null }, db);

// ---------- Historial ----------

/** Empieza un entreno nuevo con los mismos ejercicios de uno anterior, con las series rellenas con lo que se hizo. */
export async function repeatWorkout(sourceId: string, db: GymDB = defaultDb): Promise<string | null> {
  const source = await db.workouts.get(sourceId);
  if (!source) return null;
  if (source.routine_id && (await db.routines.get(source.routine_id)) && !(await db.routines.get(source.routine_id))!.deleted_at) {
    return startWorkout({ routineId: source.routine_id }, db);
  }
  const id = await startWorkout({ name: source.name }, db);
  const entries = live(await db.workout_exercises.where('workout_id').equals(sourceId).toArray()).sort((a, b) => a.position - b.position);
  for (const e of entries) await addExerciseToWorkout(id, e.exercise_id, db);
  return id;
}


export async function updateWorkout(id: string, change: Partial<Workout>, db: GymDB = defaultDb) {
  await updateRows('workouts', [id], change, db);
}
