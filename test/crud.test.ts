import { beforeEach, expect, test } from 'vitest';
import { api, exercise, push, resetDb, session } from './helpers';

beforeEach(async () => {
  await resetDb();
  await push({ exercises: [exercise('bench', 'chest'), exercise('dip', 'triceps')] });
});

const routine = { name: 'Push', exercises: [
  { exercise_id: 'bench', target_sets: 4, rep_min: 6, rep_max: 8 },
  { exercise_id: 'dip', target_sets: 3 },
] };

test('crea un ejercicio y lo devuelve completo', async () => {
  const r = await api('POST', '/api/exercises', { name: 'Remo', primary_muscle: 'back', secondary_muscles: [{ muscle_id: 'biceps' }] });
  expect(r.status).toBe(201);
  expect(r.data).toMatchObject({ name: 'Remo', tracking_type: 'weight_reps', weight_step: 2.5, secondary_muscles: [{ muscle_id: 'biceps', factor: 0.5 }] });
  expect((await api('GET', `/api/exercises/${r.data.id}`)).data).toEqual(r.data);
});

test('un ejercicio sin nombre da 422', async () => {
  expect((await api('POST', '/api/exercises', { primary_muscle: 'back' })).status).toBe(422);
  expect((await api('POST', '/api/exercises', { name: ' ', primary_muscle: 'back' })).status).toBe(422);
});

test('PATCH cambia solo lo enviado', async () => {
  const r = await api('PATCH', '/api/exercises/bench', { default_rest_sec: 180 });
  expect(r.data).toMatchObject({ name: 'bench', default_rest_sec: 180 });
});

test('PATCH gana aunque el reloj del móvil fuese adelantado', async () => {
  const future = Date.now() + 3_600_000;
  await push({ exercises: [exercise('bench', 'chest', { updated_at: future })] });
  expect((await api('PATCH', '/api/exercises/bench', { name: 'Press banca' })).data.name).toBe('Press banca');
});

test('PATCH rechaza campos que no existen', async () => {
  expect((await api('PATCH', '/api/exercises/bench', { nombre: 'x' })).status).toBe(400);
});

test('archivar oculta de la lista sin borrar', async () => {
  await api('PATCH', '/api/exercises/bench', { archived_at: 123 });
  expect((await api('GET', '/api/exercises')).data.map((e: any) => e.id)).toEqual(['dip']);
  expect((await api('GET', '/api/exercises?archived=1')).data.map((e: any) => e.id)).toEqual(['bench']);
});

test('borrar un ejercicio lo quita de la lista y da 404', async () => {
  expect((await api('DELETE', '/api/exercises/bench')).status).toBe(204);
  expect((await api('GET', '/api/exercises/bench')).status).toBe(404);
  expect((await api('DELETE', '/api/exercises/bench')).status).toBe(404);
});

test('crea una rutina con sus ejercicios en orden', async () => {
  const r = await api('POST', '/api/routines', routine);
  expect(r.status).toBe(201);
  expect(r.data.exercises.map((e: any) => [e.exercise_id, e.position, e.target_sets])).toEqual([['bench', 0, 4], ['dip', 1, 3]]);
});

test('PUT reordena, añade y quita ejercicios de la rutina', async () => {
  const { data } = await api('POST', '/api/routines', routine);
  const [a, b] = data.exercises;
  const r = await api('PUT', `/api/routines/${data.id}`, { ...data, exercises: [b, { exercise_id: 'bench', target_sets: 1 }] });
  expect(r.data.exercises.map((e: any) => e.exercise_id)).toEqual(['dip', 'bench']);
  expect(r.data.exercises[0].id).toBe(b.id);
  expect(r.data.exercises[1].id).not.toBe(a.id);
});

test('duplicar una rutina crea una copia independiente', async () => {
  const { data } = await api('POST', '/api/routines', routine);
  const copy = await api('POST', `/api/routines/${data.id}/duplicate`);
  expect(copy.status).toBe(201);
  expect(copy.data.name).toBe('Push (copia)');
  expect(copy.data.exercises).toHaveLength(2);
  await api('PUT', `/api/routines/${copy.data.id}`, { ...copy.data, exercises: [] });
  expect((await api('GET', `/api/routines/${data.id}`)).data.exercises).toHaveLength(2);
});

test('la lista de rutinas incluye sus ejercicios', async () => {
  await api('POST', '/api/routines', routine);
  const { data } = await api('GET', '/api/routines');
  expect(data).toHaveLength(1);
  expect(data[0].exercises).toHaveLength(2);
});

test('rango de repeticiones invertido da 422', async () => {
  expect((await api('POST', '/api/routines', { name: 'x', exercises: [{ exercise_id: 'bench', rep_min: 10, rep_max: 5 }] })).status).toBe(422);
});

test('crea, lee y edita un entreno con sus series', async () => {
  const r = await api('POST', '/api/workouts', {
    name: 'Libre', local_date: '2026-12-16', started_at: 1000,
    exercises: [{ exercise_id: 'bench', sets: [{ weight_kg: 80, reps: 8, completed_at: 1100 }, { weight_kg: 80, reps: 7, completed_at: 1200 }] }],
  });
  expect(r.status).toBe(201);
  const ex = r.data.exercises[0];
  const edited = await api('PUT', `/api/workouts/${r.data.id}`, { ...r.data, exercises: [{ ...ex, sets: [{ ...ex.sets[0], reps: 9 }] }] });
  expect(edited.data.exercises[0].sets.map((s: any) => s.reps)).toEqual([9]);
});

test('borrar una rutina no altera el historial', async () => {
  const { data } = await api('POST', '/api/routines', routine);
  await push(session('w1', '2026-12-14', [['bench', [['working', 80, 8]]]], { routine_id: data.id }));
  await api('DELETE', `/api/routines/${data.id}`);
  expect((await api('GET', '/api/workouts/w1')).data.exercises[0].sets).toHaveLength(1);
});

test('el historial sale del más reciente al más antiguo, con resumen y por páginas', async () => {
  for (const day of ['2026-12-10', '2026-12-14', '2026-12-12'])
    await push(session(`w${day}`, day, [['bench', [['warmup', 40, 10], ['working', 80, 8]]]]));
  const p1 = await api('GET', '/api/workouts?limit=2');
  expect(p1.data.items.map((w: any) => w.local_date)).toEqual(['2026-12-14', '2026-12-12']);
  expect(p1.data.items[0]).toMatchObject({ exercise_count: 1, set_count: 1, tonnage_kg: 640 });
  const p2 = await api('GET', `/api/workouts?limit=2&before=${p1.data.next}`);
  expect(p2.data.items.map((w: any) => w.local_date)).toEqual(['2026-12-10']);
  expect(p2.data.next).toBeNull();
});

test('un entreno sin series aparece en el historial', async () => {
  await push(session('w1', '2026-12-14', []));
  expect((await api('GET', '/api/workouts')).data.items[0]).toMatchObject({ id: 'w1', set_count: 0, tonnage_kg: 0 });
});

test('"última vez" da las series de la sesión anterior, no la actual', async () => {
  await push(session('w1', '2026-12-09', [['bench', [['warmup', 40, 10], ['working', 80, 8], ['working', 80, 7]]]]));
  await push(session('w2', '2026-12-16', [['bench', [['working', 82.5, 6]]]]));
  const r = await api('GET', '/api/exercises/bench/last?exclude=w2');
  expect(r.data.local_date).toBe('2026-12-09');
  expect(r.data.sets.map((s: any) => [s.weight_kg, s.reps])).toEqual([[40, 10], [80, 8], [80, 7]]);
});

test('"última vez" de un ejercicio sin historial es null', async () => {
  expect((await api('GET', '/api/exercises/bench/last')).data).toBeNull();
});

test('los umbrales de un músculo se pueden cambiar', async () => {
  const r = await api('PATCH', '/api/muscle-groups/chest', { sets_optimal_max: 16 });
  expect(r.data).toMatchObject({ name: 'Pecho', sets_optimal_max: 16 });
  expect((await api('GET', '/api/muscle-groups')).data).toHaveLength(10);
});
