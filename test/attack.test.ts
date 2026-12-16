/**
 * Berto intenta leer, modificar, borrar y sincronizar datos de Ana por todas las rutas.
 * Conoce todos sus ids. Al añadir una ruta nueva a la API, añádela también aquí.
 */
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import worker from '../worker/worker';
import { at, call, claimAdmin, exercise, resetDb, session, signUp, type TestUser } from './helpers';

const FUTURE = Date.now() + 10 * 365 * 86_400_000; // gana a cualquier versión de Ana
const DAY = '2026-12-14';
const DATA_TABLES = ['muscle_targets', 'exercises', 'exercise_secondary_muscles', 'routines', 'routine_exercises', 'workouts', 'workout_exercises', 'sets', 'settings'];

let ana: TestUser;
let berto: TestUser;
let admin: TestUser;

const rowsOf = async (user: TestUser) => {
  const results = await env.DB.batch(DATA_TABLES.map((t) => env.DB.prepare(`SELECT * FROM ${t} WHERE user_id = ? ORDER BY 1, 2, 3`).bind(user.id)));
  return Object.fromEntries(DATA_TABLES.map((t, i) => [t, results[i]!.results]));
};
const sync = (user: TestUser, changes: unknown, cursor: unknown = {}) => user.api('POST', '/api/sync', { cursor, changes });

/** Todo lo de Ana lleva SECRETO en los textos y 77,77 kg en las series: fácil de reconocer si se escapa. */
const anaData = () => {
  const w = session('ana-w', DAY, [['ana-ex', [['working', 77.77, 7]]]], { name: 'SECRETO entreno', notes: 'SECRETO', routine_id: 'ana-r', bodyweight_kg: 77.77 });
  return {
    exercises: [exercise('ana-ex', 'chest', { name: 'SECRETO ejercicio', notes: 'SECRETO', secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }] })],
    routines: [{ id: 'ana-r', name: 'SECRETO rutina', notes: 'SECRETO', created_at: 1, updated_at: 1 }],
    routine_exercises: [{ id: 'ana-re', routine_id: 'ana-r', exercise_id: 'ana-ex', position: 0, notes: 'SECRETO', updated_at: 1 }],
    ...w,
    settings: [{ key: 'bodyweight_kg', value: '77.77', updated_at: 5 }, { key: 'plates', value: '[77.77]', updated_at: 5 }],
    muscle_groups: [{ id: 'chest', name: 'Pecho', sets_maintenance: 7, sets_optimal_min: 17, sets_optimal_max: 27, updated_at: 5 }],
  };
};
const leaks = (data: unknown) => /SECRETO|77[.,]77|ana-/.test(JSON.stringify(data) ?? '');

beforeEach(async () => {
  await resetDb();
  admin = await claimAdmin();
  ana = await signUp(admin, 'ana');
  berto = await signUp(admin, 'berto');
  expect((await sync(ana, anaData())).status).toBe(200);
});

describe('leer', () => {
  const READS = [
    '/api/exercises', '/api/exercises?archived=1', '/api/exercises/ana-ex', '/api/exercises/ana-ex/last', '/api/exercises/ana-ex/last?exclude=x',
    '/api/routines', '/api/routines?archived=1', '/api/routines/ana-r', '/api/workouts', '/api/workouts?limit=100', '/api/workouts/ana-w',
    '/api/muscle-groups', '/api/muscle-groups/chest', '/api/analytics/overview?range=all&today=2026-12-16',
    '/api/analytics/exercises/ana-ex?range=all&today=2026-12-16', '/api/export?format=json', '/api/export?format=csv',
    '/api/auth/me', '/api/auth/sessions',
  ];

  test.each(READS)('GET %s no enseña nada de Ana', async (path) => {
    const fetchAs = async (u: TestUser) => {
      const res = await worker.fetch(new Request(`https://gym.test${path}`, { headers: { Cookie: u.cookie } }) as any, env as any);
      return res.text();
    };
    expect(leaks(await fetchAs(berto))).toBe(false);
    expect(leaks(await fetchAs(admin))).toBe(false); // ser administrador no da acceso a los datos
  });

  test('a Ana sí se le enseña lo suyo (si no, la prueba anterior no probaría nada)', async () => {
    for (const path of ['/api/exercises/ana-ex', '/api/exercises/ana-ex/last', '/api/routines/ana-r', '/api/workouts', '/api/workouts/ana-w',
      '/api/analytics/overview?range=all&today=2026-12-16', '/api/analytics/exercises/ana-ex?range=all&today=2026-12-16', '/api/export?format=json']) {
      expect(leaks((await ana.api('GET', path)).data), path).toBe(true);
    }
  });

  test.each(['/api/exercises/ana-ex', '/api/routines/ana-r', '/api/workouts/ana-w', '/api/analytics/exercises/ana-ex'])('GET %s da 404, igual que un id inventado', async (path) => {
    const real = await berto.api('GET', path);
    const fake = await berto.api('GET', path.replace('ana-', 'nadie-'));
    expect(real.status).toBe(404);
    expect(real.data).toEqual(fake.data);
  });

  test('mandar el usuario de otro en la dirección, el cuerpo o una cabecera no cambia nada', async () => {
    const headers = { Cookie: berto.cookie, 'X-User-Id': ana.id, 'X-API-KEY': 'clave-de-prueba' };
    expect(leaks((await call('GET', `/api/workouts?user_id=${ana.id}&userId=${ana.id}&user=ana`, undefined, headers)).data)).toBe(false);
    expect(leaks((await call('POST', '/api/sync', { cursor: {}, changes: {}, user_id: ana.id, userId: ana.id }, headers)).data)).toBe(false);
  });
});

describe('modificar y borrar', () => {
  const nested = { name: 'x', local_date: DAY, started_at: 1, exercises: [] };
  const WRITES: [method: string, path: string, body?: unknown][] = [
    ['PATCH', '/api/exercises/ana-ex', { name: 'pisado', secondary_muscles: [] }],
    ['PATCH', '/api/routines/ana-r', { name: 'pisado' }],
    ['PATCH', '/api/workouts/ana-w', { name: 'pisado' }],
    ['PATCH', '/api/muscle-groups/chest', { sets_optimal_max: 20 }],
    ['DELETE', '/api/exercises/ana-ex'],
    ['DELETE', '/api/routines/ana-r'],
    ['DELETE', '/api/workouts/ana-w'],
    ['POST', '/api/routines/ana-r/duplicate'],
    ['PUT', '/api/exercises/ana-ex', { name: 'pisado', primary_muscle: 'back', secondary_muscles: [] }],
    ['PUT', '/api/routines/ana-r', nested],
    ['PUT', '/api/workouts/ana-w', nested],
    ['POST', '/api/exercises', { id: 'ana-ex', name: 'pisado', primary_muscle: 'back', user_id: 'ana' }],
    ['POST', '/api/auth/logout'],
    ['PATCH', '/api/auth/me', { name: 'pisado', color: 'red' }],
    ['DELETE', '/api/auth/me', { username: 'berto' }],
  ];

  test.each(WRITES)('%s %s no toca nada de Ana', async (method, path, body) => {
    const before = await rowsOf(ana);
    const r = await berto.api(method, path, body);
    expect(leaks({ ...r.data, id: null })).toBe(false);
    expect(await rowsOf(ana)).toEqual(before);
    if (['PATCH', 'DELETE'].includes(method) && path.includes('ana-')) expect(r.status).toBe(404);
    expect((await ana.api('GET', '/api/auth/me')).data.user).toMatchObject({ username: 'ana', name: 'ana', color: 'yellow' });
  });

  test.each([
    ['una rutina', 'PUT', '/api/routines/b-r', { name: 'x', exercises: [{ exercise_id: 'ana-ex' }] }],
    ['un entreno', 'PUT', '/api/workouts/b-w', { name: 'x', local_date: DAY, started_at: 1, exercises: [{ exercise_id: 'ana-ex', sets: [{ reps: 1 }] }] }],
    ['un entreno con su rutina', 'PUT', '/api/workouts/b-w', { name: 'x', local_date: DAY, started_at: 1, routine_id: 'ana-r', exercises: [] }],
  ])('%s propia no puede usar ejercicios ni rutinas de Ana', async (_name, method, path, body) => {
    const r = await berto.api(method, path, body);
    expect(r.status).toBe(422);
    expect(leaks(r.data)).toBe(false);
  });
});

describe('sincronizar', () => {
  test('mandar filas con los ids de Ana y fecha futura no cambia las suyas', async () => {
    const before = await rowsOf(ana);
    const stolen = Object.fromEntries(Object.entries(anaData()).map(([table, rows]) => [table, (rows as any[]).map((r) => ({
      ...r, user_id: ana.id, name: 'pisado', notes: 'pisado', weight_kg: 1, value: '1', secondary_muscles: [], updated_at: FUTURE,
    }))]));
    expect((await sync(berto, stolen)).status).toBe(200);
    expect(await rowsOf(ana)).toEqual(before);
    // Berto se ha quedado con su propia copia, y Ana sigue viendo lo suyo
    expect((await berto.api('GET', '/api/workouts/ana-w')).data.name).toBe('pisado');
    expect((await ana.api('GET', '/api/workouts/ana-w')).data.name).toBe('SECRETO entreno');
  });

  test('marcar como borradas las filas de Ana no las borra', async () => {
    const before = await rowsOf(ana);
    const dead = Object.fromEntries(Object.entries(anaData()).map(([t, rows]) => [t, (rows as any[]).map((r) => ({ ...r, deleted_at: FUTURE, updated_at: FUTURE }))]));
    await sync(berto, dead);
    expect(await rowsOf(ana)).toEqual(before);
    expect((await ana.api('GET', '/api/workouts')).data.items).toHaveLength(1);
  });

  const u = { updated_at: 1 };
  test.each([
    ['sets → entreno', { sets: [{ id: 'b', workout_exercise_id: 'ana-w-0', position: 0, ...u }] }],
    ['workout_exercises → entreno', { exercises: [exercise('b', 'chest')], workout_exercises: [{ id: 'b', workout_id: 'ana-w', exercise_id: 'b', position: 0, ...u }] }],
    ['workout_exercises → ejercicio', { ...session('b', DAY, []), workout_exercises: [{ id: 'b', workout_id: 'b', exercise_id: 'ana-ex', position: 0, ...u }] }],
    ['workouts → rutina', session('b', DAY, [], { routine_id: 'ana-r' })],
    ['routine_exercises → rutina', { exercises: [exercise('b', 'chest')], routine_exercises: [{ id: 'b', routine_id: 'ana-r', exercise_id: 'b', position: 0, ...u }] }],
    ['routine_exercises → ejercicio', { routines: [{ id: 'b', name: 'b', created_at: 1, ...u }], routine_exercises: [{ id: 'b', routine_id: 'b', exercise_id: 'ana-ex', position: 0, ...u }] }],
  ])('una fila de Berto no puede colgar de una de Ana: %s', async (_name, changes) => {
    const before = await rowsOf(berto);
    const r = await sync(berto, changes);
    expect(r.status).toBe(422);
    expect(leaks(r.data)).toBe(false);
    expect(await rowsOf(berto)).toEqual(before); // el lote entero se descarta
  });

  test('mover una fila propia a un padre de Ana tampoco', async () => {
    await sync(berto, { exercises: [exercise('b-ex', 'chest')], ...session('b-w', DAY, [['b-ex', [['working', 50, 5]]]]) });
    const r = await sync(berto, { sets: [{ id: 'b-w-0-0', workout_exercise_id: 'ana-w-0', position: 0, updated_at: FUTURE }] });
    expect(r.status).toBe(422);
  });

  test('ningún cursor, ni el de Ana ni uno inventado, baja filas de Ana', async () => {
    const { cursor } = (await sync(ana, {})).data;
    for (const c of [cursor, {}, { workouts: [-1, ''], sets: [-999, ''], settings: [0, ''] }, { workouts: [0, "' OR 1=1 --"] }]) {
      const r = await sync(berto, {}, c);
      expect(r.status).toBe(200);
      expect(leaks(r.data.changes)).toBe(false);
    }
  });

  test('lo que hace Berto no aparece en la siguiente sincronización de Ana', async () => {
    const { cursor } = (await sync(ana, {})).data;
    await sync(berto, { exercises: [exercise('ana-ex', 'back', { updated_at: FUTURE })], settings: [{ key: 'plates', value: '[1]', updated_at: FUTURE }] });
    await berto.api('PATCH', '/api/muscle-groups/chest', { sets_optimal_max: 30 });
    expect((await sync(ana, {}, cursor)).data.changes).toEqual({});
  });

  test('la actividad de uno no adelanta el cursor del otro', async () => {
    // Si el sello de sincronización fuese común, un reloj raro en una cuenta afectaría a las demás
    await env.DB.prepare('UPDATE exercises SET synced_at = 9999999999999 WHERE user_id = ?').bind(ana.id).run();
    const r = await sync(berto, { exercises: [exercise('b', 'chest')] });
    expect(r.data.changes.exercises[0].synced_at).toBeLessThan(9999999999999);
  });
});

describe('sin sesión válida', () => {
  const ROUTES: [string, string][] = [
    ['GET', '/api/exercises'], ['GET', '/api/workouts/ana-w'], ['GET', '/api/export?format=json'], ['GET', '/api/analytics/overview'], ['POST', '/api/sync'],
    ['PUT', '/api/workouts/ana-w'], ['PATCH', '/api/exercises/ana-ex'], ['DELETE', '/api/routines/ana-r'], ['GET', '/api/auth/me'], ['PATCH', '/api/auth/me'], ['DELETE', '/api/auth/me'], ['GET', '/api/auth/sessions'],
    ['POST', '/api/auth/password'], ['POST', '/api/auth/recovery'], ['GET', '/api/invites'], ['POST', '/api/invites'], ['GET', '/api/health'], ['GET', '/api/group'], ['GET', '/api/group/ana'],
  ];
  test.each(ROUTES)('%s %s da 401 y no cambia nada', async (method, path) => {
    const before = await rowsOf(ana);
    const old = berto.cookie;
    await berto.api('POST', '/api/auth/logout');
    for (const headers of [{}, { Cookie: old }, { 'X-API-KEY': 'clave-de-prueba' }] as Record<string, string>[]) {
      const r = await call(method, path, method === 'GET' ? undefined : {}, headers);
      expect(r.status).toBe(401);
      expect(leaks(r.data)).toBe(false);
    }
    expect(await rowsOf(ana)).toEqual(before);
  });
});

// ---------- Redes de seguridad para el código futuro ----------

/** Referencias a tablas o vistas con datos de usuario que no van acompañadas de su filtro por user_id. */
function unfiltered(sql: string): string[] {
  const names = [...DATA_TABLES, 'v_muscle_groups', 'v_exercise_muscles', 'v_completed_sets', 'v_set_metrics'].join('|');
  const refs = [...sql.matchAll(new RegExp(`\\b(?:FROM|JOIN|UPDATE)\\s+(${names})\\b(?:\\s+(?:AS\\s+)?(?!WHERE|ON|ORDER|GROUP|LIMIT|SET|CROSS|JOIN|LEFT)([a-z]\\w*))?`, 'g'))];
  return refs.filter(([whole, table, alias], i) => {
    const name = alias ?? table!;
    // Hasta la siguiente referencia con el mismo nombre: cada una necesita su propio filtro
    const next = refs.slice(i + 1).find((r) => (r[2] ?? r[1]) === name)?.index;
    const rest = sql.slice(refs[i]!.index! + whole.length, next);
    // Con alias se busca alias.user_id; sin él, el primer WHERE que sigue tiene que empezar por user_id
    return alias ? !new RegExp(`\\b${name}\\.user_id\\s*=`).test(rest) : !new RegExp(`^[^()]*?WHERE\\s+(?:${name}\\.)?user_id\\s*=`).test(rest);
  }).map(([whole]) => whole);
}

test('el detector de consultas sin filtro funciona', () => {
  expect(unfiltered('SELECT * FROM sets WHERE id = 1')).toHaveLength(1);
  expect(unfiltered('SELECT * FROM sets WHERE user_id = ?1 AND id = 1')).toEqual([]);
  expect(unfiltered('SELECT * FROM workouts w JOIN sets s ON s.id = w.id WHERE w.user_id = ?1')).toEqual(['JOIN sets s']);
  expect(unfiltered('DELETE FROM sets')).toHaveLength(1);
  expect(unfiltered('SELECT EXISTS (SELECT 1 FROM sets s WHERE s.id = 1) FROM x JOIN sets s ON s.user_id = ?1')).toEqual(['FROM sets s']);
});

test('ninguna consulta de la API lee o escribe datos de usuario sin filtrar por user_id', async () => {
  const seen = new Set<string>();
  const DB = { prepare: (sql: string) => { seen.add(sql); return env.DB.prepare(sql); }, batch: (list: any[]) => env.DB.batch(list) };
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await worker.fetch(new Request(`https://gym.test${path}`, {
      method, headers: { Cookie: ana.cookie }, body: body === undefined ? undefined : JSON.stringify(body),
    }) as any, { ...env, DB: DB as any });
    await res.text();
    expect(res.status, `${method} ${path}`).toBeLessThan(300);
  };
  await send('POST', '/api/sync', { cursor: {}, changes: anaData() });
  for (const path of ['/api/exercises', '/api/exercises/ana-ex', '/api/exercises/ana-ex/last', '/api/routines', '/api/workouts', '/api/workouts/ana-w', '/api/muscle-groups',
    '/api/analytics/overview?range=all', '/api/analytics/exercises/ana-ex', '/api/group', '/api/group/ana', '/api/export?format=json', '/api/export?format=csv']) await send('GET', path);
  await send('PATCH', '/api/exercises/ana-ex', { secondary_muscles: [] });
  await send('PATCH', '/api/muscle-groups/chest', { sets_optimal_max: 18 });
  await send('POST', '/api/routines/ana-r/duplicate');
  await send('PUT', '/api/workouts/ana-w', { name: 'x', local_date: DAY, started_at: 1, exercises: [] });
  await send('DELETE', '/api/workouts/ana-w');

  expect(seen.size).toBeGreaterThan(30);
  expect([...seen].flatMap((sql) => unfiltered(sql).map((ref) => `${ref} en: ${sql.replace(/\s+/g, ' ').slice(0, 200)}`))).toEqual([]);
});

test('lo que obtiene Ana no depende de que Berto use la app a la vez con los mismos ids', async () => {
  // Las mismas 120 acciones de Ana, con y sin Berto haciendo otras tantas al azar entre medias
  const play = async (withBerto: boolean) => {
    await resetDb();
    vi.useFakeTimers({ now: at('2026-12-16'), toFake: ['Date'] });
    const boss = await claimAdmin();
    const [a, b] = [await signUp(boss, 'ana'), await signUp(boss, 'berto')];
    const [forAna, forBerto] = [random(1), random(2)];
    const answers: unknown[] = [];
    for (let i = 0; i < 120; i++) {
      vi.setSystemTime(at('2026-12-16') + i * 1000);
      if (withBerto) await act(b, forBerto, i);
      const r = await act(a, forAna, i);
      answers.push([r.status, r.data]);
    }
    const rows = await rowsOf(a);
    return JSON.parse(JSON.stringify({ answers, rows }).replaceAll(a.id, 'ANA'));
  };
  try {
    const alone = await play(false);
    expect(alone.rows.sets.length).toBeGreaterThan(5);
    expect(await play(true)).toEqual(alone);
  } finally {
    vi.useRealTimers();
  }
}, 60_000);

/** Números al azar, pero siempre los mismos con la misma semilla */
const random = (seed: number) => (max: number) => {
  seed = (seed * 48271) % 2147483647;
  return seed % max;
};

/** Una acción cualquiera sobre un puñado de ids que comparten los dos usuarios */
function act(user: TestUser, next: (max: number) => number, i: number) {
  const ex = `e${next(3)}`;
  const w = `w${next(3)}`;
  const t = Date.now() + next(5000) - 2500; // relojes algo desajustados
  const steps: (() => ReturnType<TestUser['api']>)[] = [
    () => sync(user, { exercises: [exercise(ex, ['chest', 'back', 'quads'][next(3)]!, { name: `${ex} v${i}`, updated_at: t, secondary_muscles: next(2) ? [{ muscle_id: 'triceps' }] : [] })] }),
    () => sync(user, { exercises: [0, 1, 2].map((n) => exercise(`e${n}`, 'chest')), ...session(w, `2026-12-${10 + next(6)}`, [[ex, [1, 2, 3].map(() => ['working', next(100), 1 + next(12)] as [string, number, number])]], { updated_at: t }) }),
    () => sync(user, { settings: [{ key: 'plates', value: `[${next(20)}]`, updated_at: t }] }),
    () => user.api('PUT', `/api/routines/r${next(2)}`, { name: `R${i}`, exercises: [] }),
    () => user.api('DELETE', `/api/workouts/${w}`),
    () => user.api('PATCH', `/api/exercises/${ex}`, { name: `p${i}` }),
    () => user.api('GET', `/api/exercises/${ex}/last`),
    () => user.api('GET', '/api/workouts'),
    () => user.api('GET', '/api/analytics/overview?range=30d&today=2026-12-16'),
    () => user.api('GET', `/api/analytics/exercises/${ex}?range=all&today=2026-12-16`),
  ];
  return steps[next(steps.length)]!();
}
