import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import worker from '../worker/worker';
import { at, call, claimAdmin, exercise, resetDb, session, signUp, type TestUser } from './helpers';

let admin: TestUser;
let ana: TestUser;
let berto: TestUser;
const sync = async (u: TestUser, changes: object) => { const r = await u.api('POST', '/api/sync', { cursor: {}, changes }); expect(r.status, JSON.stringify(r.data)).toBe(200); };
const profile = async (viewer: TestUser, username: string) => (await viewer.api('GET', `/api/group/${username}`)).data;
const setPrivate = (u: TestUser, is_private: boolean) => u.api('PATCH', '/api/auth/me', { is_private });

beforeEach(async () => {
  vi.useFakeTimers({ now: at('2026-12-16', 12), toFake: ['Date'] });
  await resetDb();
  admin = await claimAdmin();
  ana = await signUp(admin, 'ana');
  berto = await signUp(admin, 'berto');
  return () => { vi.useRealTimers(); };
});

const EXERCISES = [
  exercise('bench', 'chest', { name: 'Press banca', notes: 'SECRETO', secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }], bar_weight: 20 }),
  exercise('pullup', 'back', { name: 'Dominadas', tracking_type: 'bodyweight_reps', bodyweight_pct: 1 }),
  exercise('plank', 'core', { name: 'Plancha', tracking_type: 'time' }),
];
const train = (u: TestUser, id: string, day: string, kg = 80, extra = {}) => sync(u, {
  exercises: EXERCISES, ...session(id, day, [['bench', [['warmup', 200, 1], ['working', kg, 8], ['working', kg + 5, 3]]], ['pullup', [['working', 10, 5], ['working', null, 12]]]],
    { bodyweight_kg: 73.5, notes: 'SECRETO', ...extra }),
});

describe('la lista del grupo', () => {
  test('salen todos, con quién soy yo marcado', async () => {
    const { data } = await ana.api('GET', '/api/group');
    expect(data.map((m: any) => [m.username, m.me])).toEqual([['alejandro', false], ['ana', true], ['berto', false]]);
    expect(Object.keys(data[0]).sort()).toEqual(['color', 'me', 'name', 'username']);
  });

  test('de un perfil privado solo se ven nombre y avatar, ni siquiera el usuario', async () => {
    await setPrivate(berto, true);
    const of = async (u: TestUser) => (await u.api('GET', '/api/group')).data.find((m: any) => m.name === 'berto');
    expect(await of(ana)).toEqual({ username: null, name: 'berto', color: 'yellow', me: false });
    expect(await of(berto)).toEqual({ username: 'berto', name: 'berto', color: 'yellow', me: true });
  });

  test('quien aún no ha creado su cuenta no aparece', async () => {
    await resetDb();
    expect((await call('GET', '/api/group', undefined, { 'X-API-KEY': 'clave-de-prueba' })).data).toEqual([]);
  });
});

describe('el perfil de un amigo', () => {
  test('entrenos, racha, tonelaje de 30 días y récords', async () => {
    await train(ana, 'w1', '2026-11-01', 100); // fuera de los 30 días
    await train(ana, 'w2', '2026-12-08', 80);
    await train(ana, 'w3', '2026-12-15', 70);
    const p = await profile(berto, 'ana');
    expect(p).toMatchObject({ username: 'ana', name: 'ana', color: 'yellow', workouts: 3, streak: 2 });
    expect(p.created_at).toBe(at('2026-12-16', 12));
    // 80×8 + 85×3 + 70×8 + 75×3 de banca, y solo el lastre de las dominadas: 2 × 10×5
    expect(p.tonnage_kg).toBe(640 + 255 + 560 + 225 + 100);
    expect(p.records).toEqual([
      { exercise: 'Dominadas', tracking_type: 'bodyweight_reps', weight_kg: 10, reps: 5, e1rm_kg: null },
      { exercise: 'Press banca', tracking_type: 'weight_reps', weight_kg: 105, reps: 3, e1rm_kg: 126.7 },
    ]);
  });

  test('últimos entrenos con sus series hechas, del más nuevo al más antiguo', async () => {
    for (let i = 1; i <= 12; i++) await train(ana, `w${i}`, `2026-12-${String(i).padStart(2, '0')}`, 60 + i);
    await sync(ana, { ...session('abierto', '2026-12-16', [['bench', [['working', 1, 1]]]], { ended_at: null }) });
    const { recent } = await profile(berto, 'ana');
    expect(recent).toHaveLength(10);
    expect(recent[0]).toEqual({
      name: 'Push', local_date: '2026-12-12', duration_sec: 3600, exercises: [
        { name: 'Press banca', tracking_type: 'weight_reps', sets: [
          { set_type: 'warmup', weight_kg: 200, reps: 1, duration_sec: null }, { set_type: 'working', weight_kg: 72, reps: 8, duration_sec: null }, { set_type: 'working', weight_kg: 77, reps: 3, duration_sec: null }] },
        { name: 'Dominadas', tracking_type: 'bodyweight_reps', sets: [
          { set_type: 'working', weight_kg: 10, reps: 5, duration_sec: null }, { set_type: 'working', weight_kg: null, reps: 12, duration_sec: null }] },
      ],
    });
  });

  test('rutinas con lo necesario para copiarlas, sin archivadas ni borradas', async () => {
    const r = (id: string, extra = {}) => ({ id, name: id, notes: 'SECRETO', created_at: 1, updated_at: 1, ...extra });
    await sync(ana, { exercises: EXERCISES, routines: [r('Empuje'), r('vieja', { archived_at: 5 }), r('borrada', { deleted_at: 5 })],
      routine_exercises: [
        { id: 'b', routine_id: 'Empuje', exercise_id: 'pullup', position: 1, target_sets: 4, updated_at: 1 },
        { id: 'a', routine_id: 'Empuje', exercise_id: 'bench', position: 0, target_sets: 3, rep_min: 6, rep_max: 8, target_rir: 2, rest_sec: 150, notes: 'SECRETO', updated_at: 1 },
        { id: 'c', routine_id: 'Empuje', exercise_id: 'plank', position: 2, deleted_at: 5, updated_at: 1 },
        { id: 'd', routine_id: 'vieja', exercise_id: 'bench', position: 0, updated_at: 1 },
        { id: 'e', routine_id: 'borrada', exercise_id: 'bench', position: 0, updated_at: 1 }] });
    const { routines } = await profile(berto, 'ana');
    expect(routines).toHaveLength(1);
    expect(routines[0].name).toBe('Empuje');
    expect(routines[0].exercises[0]).toEqual({
      exercise: { id: 'bench', name: 'Press banca', primary_muscle: 'chest', secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }], tracking_type: 'weight_reps',
        weight_step: 2.5, bar_weight: 20, default_rest_sec: 120, bodyweight_pct: 0 },
      target_sets: 3, rep_min: 6, rep_max: 8, target_rir: 2, rest_sec: 150, superset_group: null,
    });
    expect(routines[0].exercises.map((e: any) => e.exercise.id)).toEqual(['bench', 'pullup']);
  });

  test('el peso corporal y las notas no salen nunca, ni se pueden deducir', async () => {
    const seen = async (bodyweight_kg: number) => {
      await train(ana, 'w1', '2026-12-15', 80, { bodyweight_kg, updated_at: at('2026-12-15') + bodyweight_kg });
      await sync(ana, { settings: [{ key: 'bodyweight_kg', value: String(bodyweight_kg), updated_at: Date.now() + bodyweight_kg }] });
      return JSON.stringify(await profile(berto, 'ana'));
    };
    const light = await seen(60);
    const heavy = await seen(120);
    expect(heavy).toBe(light); // pese lo que pese, los demás ven exactamente lo mismo
    expect(light).not.toMatch(/SECRETO|bodyweight_kg|notes|rir":[0-9]/);
  });

  test('un entreno borrado deja de verse al momento', async () => {
    await train(ana, 'w1', '2026-12-15');
    expect((await profile(berto, 'ana')).workouts).toBe(1);
    await ana.api('DELETE', '/api/workouts/w1');
    expect(await profile(berto, 'ana')).toMatchObject({ workouts: 0, streak: 0, tonnage_kg: 0, records: [], recent: [] });
  });

  test('una cuenta recién creada no falla', async () => {
    expect(await profile(ana, 'berto')).toMatchObject({ workouts: 0, streak: 0, tonnage_kg: 0, records: [], recent: [], routines: [] });
  });
});

describe('perfil privado', () => {
  test('da lo mismo que un usuario que no existe, también para el administrador', async () => {
    await train(berto, 'w1', '2026-12-15');
    await profile(ana, 'berto'); // ya estaba calculado de antes
    await setPrivate(berto, true);
    for (const viewer of [ana, admin]) {
      const hidden = await viewer.api('GET', '/api/group/berto');
      const missing = await viewer.api('GET', '/api/group/nadie');
      expect(hidden.status).toBe(404);
      expect(hidden.data).toEqual(missing.data);
    }
    expect((await berto.api('GET', '/api/group/berto')).status).toBe(200);
    await setPrivate(berto, false);
    expect((await profile(ana, 'berto')).workouts).toBe(1);
  });

  test('solo admite sí o no', async () => {
    expect((await ana.api('PATCH', '/api/auth/me', { is_private: 'no' })).status).toBe(400);
    expect((await setPrivate(ana, true)).data.user.is_private).toBe(true);
  });

  test('sin sesión no se ve nada', async () => {
    expect((await call('GET', '/api/group')).status).toBe(401);
    expect((await call('GET', '/api/group/ana')).status).toBe(401);
  });

  test('el grupo es de solo lectura', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect((await ana.api(method, '/api/group/berto', {})).status).toBe(404);
  });
});

describe('coste', () => {
  const rowsRead = async (viewer: TestUser, path: string) => {
    let rows = 0;
    const count = (r: any) => { rows += r.meta.rows_read; return r; };
    const wrap = (s: any): any => ({ raw: s, bind: (...a: unknown[]) => wrap(s.bind(...a)), all: async () => count(await s.all()), run: async () => count(await s.run()), first: async (c?: string) => { const r = count(await s.all()).results[0] ?? null; return c && r ? r[c] : r; } });
    const DB = { prepare: (sql: string) => wrap(env.DB.prepare(sql)), batch: async (l: any[]) => (await env.DB.batch(l.map((s) => s.raw))).map(count) };
    const res = await worker.fetch(new Request(`https://gym.test${path}`, { headers: { Cookie: viewer.cookie } }) as any, { ...env, DB: DB as any });
    expect(res.status).toBe(200);
    await res.text();
    return rows;
  };

  test('volver a ver un perfil sin novedades casi no lee filas', async () => {
    const days = Array.from({ length: 100 }, (_, i) => new Date(at('2026-12-15') - i * 86_400_000).toISOString().slice(0, 10));
    const all = days.map((d) => session(`w${d}`, d, [['bench', Array.from({ length: 5 }, () => ['working', 80, 8] as [string, number, number])]]));
    await sync(ana, { exercises: EXERCISES, workouts: all.flatMap((s) => s.workouts), workout_exercises: all.flatMap((s) => s.workout_exercises), sets: all.flatMap((s) => s.sets) });
    expect(await rowsRead(berto, '/api/group/ana')).toBeGreaterThan(500);
    expect(await rowsRead(berto, '/api/group/ana')).toBeLessThan(60);
  });

  test('al día siguiente se recalcula aunque no haya novedades: la racha depende de la fecha', async () => {
    await train(ana, 'w1', '2026-12-08');
    expect((await profile(berto, 'ana')).streak).toBe(1);
    vi.setSystemTime(at('2026-12-22', 12));
    expect((await profile(berto, 'ana')).streak).toBe(0);
  });
});
