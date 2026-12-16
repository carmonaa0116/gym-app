import { beforeEach, expect, test } from 'vitest';
import { claimAdmin, exercise, resetDb, session, signUp, type TestUser } from './helpers';

let a: TestUser;
let b: TestUser;
beforeEach(async () => {
  await resetDb();
  a = await claimAdmin();
  b = await signUp(a, 'berto');
});

const push = (u: TestUser, changes: unknown) => u.api('POST', '/api/sync', { cursor: {}, changes });
const workout = (kg: number) => session('w1', '2026-12-14', [['base-press-banca', [['working', kg, 8]]]]);

test('dos personas cargan los mismos ejercicios básicos y cada una guarda sus series', async () => {
  for (const [user, kg] of [[a, 80], [b, 50]] as const) {
    const r = await push(user, { exercises: [exercise('base-press-banca', 'chest')], ...workout(kg) });
    expect(r.status).toBe(200);
  }
  expect((await a.api('GET', '/api/workouts/w1')).data.exercises[0].sets[0].weight_kg).toBe(80);
  expect((await b.api('GET', '/api/workouts/w1')).data.exercises[0].sets[0].weight_kg).toBe(50);
});

test('cada uno solo baja lo suyo', async () => {
  await push(a, { exercises: [exercise('base-press-banca', 'chest')], ...workout(80) });
  const { data } = await b.api('POST', '/api/sync', { cursor: {}, changes: {} });
  expect(Object.keys(data.changes).sort()).toEqual(['muscle_groups', 'settings']);
});

test('una serie no puede colgar del entreno de otro', async () => {
  await push(a, { exercises: [exercise('base-press-banca', 'chest')], ...workout(80) });
  const r = await push(b, { sets: [{ id: 'x', workout_exercise_id: 'w1-0', position: 9, updated_at: 1 }] });
  expect(r.status).toBe(422);
});

test('el user_id que venga en la petición se ignora', async () => {
  await push(b, { exercises: [{ ...exercise('mio', 'chest'), user_id: 'admin' }] });
  expect((await a.api('GET', '/api/exercises')).data).toEqual([]);
  expect((await b.api('GET', '/api/exercises')).data.map((e: any) => e.id)).toEqual(['mio']);
});

test('los umbrales por músculo son de cada uno', async () => {
  await a.api('PATCH', '/api/muscle-groups/chest', { sets_optimal_max: 16 });
  const of = async (u: TestUser) => (await u.api('GET', '/api/muscle-groups/chest')).data.sets_optimal_max;
  expect([await of(a), await of(b)]).toEqual([16, 20]);
});
