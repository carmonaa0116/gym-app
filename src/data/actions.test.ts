import { beforeEach, describe, expect, it } from 'vitest';
import {
  addExerciseToWorkout, addSet, addWarmups, copySharedRoutine, discardWorkout, duplicateRoutine, ensureDefaults, finishWorkout, lastSession,
  loadStarterExercises, moveToEnd, removeEntry, saveExercise, saveRoutine, startWorkout, swapExercise, updateSet,
} from './actions';
import type { SharedExercise, SharedRoutine } from '../../shared/group';
import { freshDb } from './testkit';

let db = freshDb();
beforeEach(async () => { db = freshDb(); await ensureDefaults(db); });

const exercise = (name: string, extra = {}) => saveExercise({ name, primary_muscle: 'chest', secondary_muscles: [], tracking_type: 'weight_reps', weight_step: 2.5, bar_weight: null, default_rest_sec: 90, bodyweight_pct: 0, notes: null, ...extra }, db);
const sets = async (workoutId: string) => {
  const entries = (await db.workout_exercises.where('workout_id').equals(workoutId).toArray()).filter((e) => !e.deleted_at).sort((a, b) => a.position - b.position);
  return Promise.all(entries.map(async (e) => ({ entry: e, sets: (await db.sets.where('workout_exercise_id').equals(e.id).toArray()).filter((s) => !s.deleted_at).sort((a, b) => a.position - b.position) })));
};
const doAll = async (workoutId: string) => {
  for (const { sets: list } of await sets(workoutId)) for (const s of list) await updateSet(s.id, { completed_at: Date.now() }, db);
};

describe('arranque', () => {
  it('crea los 10 grupos musculares y los ajustes sin conexión, una sola vez', async () => {
    await ensureDefaults(db);
    expect(await db.muscle_groups.count()).toBe(10);
    expect(await db.settings.count()).toBe(2);
    expect((await db.muscle_groups.toArray()).every((m) => m.dirty === 0)).toBe(true); // nada que enviar
  });

  it('las plantillas de ejercicios no se duplican al cargarlas dos veces', async () => {
    const first = await loadStarterExercises(db);
    expect(first).toBeGreaterThan(15);
    expect(await loadStarterExercises(db)).toBe(0);
    expect(await db.exercises.count()).toBe(first);
  });
});

describe('entreno', () => {
  it('desde una rutina rellena las series con lo hecho la última vez', async () => {
    const press = await exercise('Press');
    const routine = await saveRoutine({ name: 'Empuje', notes: null, exercises: [{ exercise_id: press, target_sets: 3, rep_min: 6, rep_max: 10, target_rir: null, rest_sec: 120, superset_group: null, notes: null }] }, db);

    const first = await startWorkout({ routineId: routine }, db);
    let s1 = (await sets(first))[0]!.sets;
    expect(s1).toHaveLength(3);
    expect(s1.map((s) => s.reps)).toEqual([6, 6, 6]); // sin historial: el mínimo del rango
    await updateSet(s1[0]!.id, { weight_kg: 80, reps: 8, completed_at: 1 }, db);
    await updateSet(s1[1]!.id, { weight_kg: 80, reps: 7, completed_at: 1 }, db);
    await updateSet(s1[2]!.id, { weight_kg: 77.5, reps: 6, completed_at: 1 }, db);
    expect(await finishWorkout(first, db)).toBe('saved');

    const second = await startWorkout({ routineId: routine }, db);
    s1 = (await sets(second))[0]!.sets;
    expect(s1.map((s) => [s.weight_kg, s.reps, s.completed_at])).toEqual([[80, 8, null], [80, 7, null], [77.5, 6, null]]);
    expect((await lastSession(press, second, db))?.sets).toHaveLength(3);
  });

  it('al terminar se descartan las series sin hacer y los ejercicios vacíos', async () => {
    const a = await exercise('A');
    const b = await exercise('B');
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    await addExerciseToWorkout(w, b, db);
    const [ea, eb] = await sets(w);
    await updateSet(ea!.sets[0]!.id, { completed_at: 5 }, db);
    expect(await finishWorkout(w, db)).toBe('saved');

    const left = await sets(w);
    expect(left).toHaveLength(1);
    expect(left[0]!.entry.id).toBe(ea!.entry.id);
    expect(left[0]!.sets).toHaveLength(1);
    expect(eb).toBeDefined();
    expect((await db.workouts.get(w))?.ended_at).toBeGreaterThan(0);
  });

  it('terminar sin ninguna serie hecha descarta el entreno', async () => {
    const a = await exercise('A');
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    expect(await finishWorkout(w, db)).toBe('empty');
    expect((await db.workouts.get(w))?.deleted_at).toBeGreaterThan(0);
  });

  it('descartar se puede deshacer entero', async () => {
    const a = await exercise('A');
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    await doAll(w);
    const undo = await discardWorkout(w, db);
    expect((await sets(w))).toHaveLength(0);
    await undo();
    expect((await sets(w))[0]!.sets.length).toBeGreaterThan(0);
    expect((await db.workouts.get(w))?.deleted_at).toBeNull();
  });

  it('los calentamientos se insertan delante sin perder las series de trabajo', async () => {
    const a = await exercise('A');
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    const { entry, sets: before } = (await sets(w))[0]!;
    await addWarmups(entry.id, [{ weight_kg: 40, reps: 10 }, { weight_kg: 60, reps: 5 }], db);
    const after = (await sets(w))[0]!.sets;
    expect(after.map((s) => s.set_type)).toEqual(['warmup', 'warmup', ...before.map(() => 'working')]);
    expect(after.map((s) => s.position)).toEqual(after.map((_, i) => i));
  });

  it('añadir serie copia la anterior', async () => {
    const a = await exercise('A');
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    const { entry, sets: list } = (await sets(w))[0]!;
    await updateSet(list.at(-1)!.id, { weight_kg: 50, reps: 9 }, db);
    await addSet(entry.id, db);
    const after = (await sets(w))[0]!.sets;
    expect(after.at(-1)).toMatchObject({ weight_kg: 50, reps: 9, completed_at: null, position: list.length });
  });

  it('cambiar de ejercicio conserva el hueco; "hacer luego" lo manda al final', async () => {
    const [a, b, c] = [await exercise('A'), await exercise('B'), await exercise('C')];
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    await addExerciseToWorkout(w, b, db);
    let list = await sets(w);
    await swapExercise(list[0]!.entry.id, c, db);
    list = await sets(w);
    expect(list.map((x) => x.entry.exercise_id)).toEqual([c, b]);

    await moveToEnd(w, list[0]!.entry.id, db);
    list = await sets(w);
    expect(list.map((x) => x.entry.exercise_id)).toEqual([b, c]);
  });

  it('quitar un ejercicio devuelve la función de deshacer', async () => {
    const a = await exercise('A');
    const w = await startWorkout({}, db);
    await addExerciseToWorkout(w, a, db);
    const { entry } = (await sets(w))[0]!;
    const undo = await removeEntry(entry.id, db);
    expect(await sets(w)).toHaveLength(0);
    await undo();
    expect((await sets(w))[0]!.sets.length).toBe(3);
  });
});

describe('rutinas', () => {
  it('duplicar copia las líneas con identificadores nuevos', async () => {
    const a = await exercise('A');
    const id = await saveRoutine({ name: 'Pierna', notes: 'nota', exercises: [{ exercise_id: a, target_sets: 4, rep_min: 5, rep_max: 8, target_rir: 2, rest_sec: 150, superset_group: null, notes: null }] }, db);
    const copy = await duplicateRoutine(id, db);
    expect(copy).not.toBe(id);
    expect((await db.routines.get(copy!))?.name).toBe('Pierna (copia)');
    const [orig] = await db.routine_exercises.where('routine_id').equals(id).toArray();
    const [dup] = await db.routine_exercises.where('routine_id').equals(copy!).toArray();
    expect(dup).toMatchObject({ target_sets: 4, rep_min: 5, rep_max: 8, target_rir: 2, rest_sec: 150 });
    expect(dup!.id).not.toBe(orig!.id);
  });

  it('al editar una rutina y quitar ejercicios, las líneas sobrantes se borran', async () => {
    const [a, b] = [await exercise('A'), await exercise('B')];
    const line = (exercise_id: string) => ({ exercise_id, target_sets: 3, rep_min: null, rep_max: null, target_rir: null, rest_sec: null, superset_group: null, notes: null });
    const id = await saveRoutine({ name: 'R', notes: null, exercises: [line(a), line(b)] }, db);
    const before = (await db.routine_exercises.where('routine_id').equals(id).toArray()).sort((x, y) => x.position - y.position);
    await saveRoutine({ id, name: 'R', notes: null, exercises: [line(b)] }, db);
    const after = (await db.routine_exercises.where('routine_id').equals(id).toArray()).filter((r) => !r.deleted_at);
    expect(after).toHaveLength(1);
    expect(after[0]!.exercise_id).toBe(b);
    expect(after[0]!.id).toBe(before[0]!.id); // se reutiliza la línea de la misma posición (la 0)
  });
});

describe('copiar la rutina de un amigo', () => {
  const shared = (id: string, name: string, extra: Partial<SharedExercise> = {}): SharedExercise => ({
    id, name, primary_muscle: 'chest', secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }], tracking_type: 'weight_reps', weight_step: 2.5, bar_weight: 20, default_rest_sec: 150, bodyweight_pct: 0, ...extra,
  });
  const routine = (...list: SharedExercise[]): SharedRoutine => ({
    id: 'suya', name: 'Empuje', exercises: list.map((exercise, i) => ({ exercise, target_sets: 4, rep_min: 6, rep_max: 8, target_rir: 1, rest_sec: 120, superset_group: i < 2 ? 1 : null })),
  });
  const lines = async (id: string) => (await db.routine_exercises.where('routine_id').equals(id).toArray()).sort((a, b) => a.position - b.position);

  it('crea una rutina propia, con los objetivos y en orden, lista para sincronizar', async () => {
    const { id, created } = await copySharedRoutine(routine(shared('base-press-banca', 'Press banca'), shared('x1', 'Aperturas')), 'Ana', db);
    expect(created).toBe(2);
    expect(id).not.toBe('suya');
    expect(await db.routines.get(id)).toMatchObject({ name: 'Empuje', notes: null, dirty: 1 });
    expect((await lines(id)).map((l) => [l.target_sets, l.rep_min, l.rep_max, l.target_rir, l.rest_sec, l.superset_group])).toEqual([[4, 6, 8, 1, 120, 1], [4, 6, 8, 1, 120, 1]]);
    const added = await db.exercises.toArray();
    expect(added.find((e) => e.name === 'Aperturas')).toMatchObject({ secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }], bar_weight: 20, default_rest_sec: 150, notes: null, dirty: 1 });
    expect(added.find((e) => e.name === 'Aperturas')!.id).not.toBe('x1');
  });

  it('usa mis ejercicios aunque se escriban distinto, y no los toca', async () => {
    const mine = await exercise('Elevación de gemelos', { default_rest_sec: 45, notes: 'mía' });
    const { id, created } = await copySharedRoutine(routine(shared('z', ' elevacion de GEMELOS ')), 'Ana', db);
    expect(created).toBe(0);
    expect((await lines(id))[0]!.exercise_id).toBe(mine);
    expect(await db.exercises.get(mine)).toMatchObject({ default_rest_sec: 45, notes: 'mía' });
  });

  it('reconoce un ejercicio básico que he renombrado, pero no uno que no tiene nada que ver', async () => {
    await loadStarterExercises(db);
    await saveExercise({ ...(await db.exercises.get('base-press-banca'))!, name: 'Bench' }, db);
    const a = await copySharedRoutine(routine(shared('base-press-banca', 'Press banca')), 'Ana', db);
    expect((await lines(a.id))[0]!.exercise_id).toBe('base-press-banca');
    const b = await copySharedRoutine(routine(shared('base-press-banca', 'Sentadilla búlgara', { primary_muscle: 'quads' })), 'Ana', db);
    expect(b.created).toBe(1);
    expect((await lines(b.id))[0]!.exercise_id).not.toBe('base-press-banca');
  });

  it('el mismo ejercicio dos veces se crea una sola; un nombre repetido lleva el de su dueño', async () => {
    const twice = routine(shared('q', 'Cruces'), shared('q', 'Cruces'));
    expect((await copySharedRoutine(twice, 'Ana', db)).created).toBe(1);
    const again = await copySharedRoutine(twice, 'Ana', db);
    expect(again.created).toBe(0);
    expect((await db.routines.get(again.id))?.name).toBe('Empuje (de Ana)');
  });

  it('un ejercicio que borré no vuelve a aparecer con su historial: se crea otro', async () => {
    await loadStarterExercises(db);
    await db.exercises.update('base-press-banca', { deleted_at: 5 });
    const { id } = await copySharedRoutine(routine(shared('base-press-banca', 'Press banca')), 'Ana', db);
    const used = (await lines(id))[0]!.exercise_id;
    expect(used).not.toBe('base-press-banca');
    expect(await db.exercises.get(used)).toMatchObject({ name: 'Press banca' });
  });
});
