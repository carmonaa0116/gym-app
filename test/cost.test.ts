import { env } from 'cloudflare:workers';
import { beforeEach, expect, test } from 'vitest';
import worker from '../worker/worker';
import { api, exercise, KEY, push, resetDb, session } from './helpers';

/** Ejecuta un GET contando las filas que D1 lee: es lo que limita el plan gratuito. */
async function rowsRead(path: string): Promise<number> {
  let rows = 0;
  const count = (r: any) => { rows += r.meta.rows_read; return r; };
  const wrap = (s: any): any => ({
    raw: s,
    bind: (...args: unknown[]) => wrap(s.bind(...args)),
    all: async () => count(await s.all()),
    first: async (column?: string) => { const row = count(await s.all()).results[0] ?? null; return column && row ? row[column] : row; },
  });
  const DB = {
    prepare: (sql: string) => wrap(env.DB.prepare(sql)),
    batch: async (list: any[]) => (await env.DB.batch(list.map((s) => s.raw))).map(count),
  };
  const res = await worker.fetch(new Request(`https://gym.test${path}`, { headers: { 'X-API-KEY': KEY } }) as any, { ...env, DB: DB as any });
  expect(res.status).toBe(200);
  await res.text();
  return rows;
}

// 200 entrenos × 2 ejercicios × 4 series = 1.600 series. El rango de 7 días se amplía hasta el
// lunes: 10 entrenos, a unas 42 filas cada uno (entreno, ejercicios y series, con sus índices)
beforeEach(async () => {
  await resetDb();
  await push({ exercises: [exercise('bench', 'chest'), exercise('row', 'back')] });
  const sets = Array.from({ length: 4 }, () => ['working', 80, 8] as [string, number, number]);
  const days = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 11, 16 - i)).toISOString().slice(0, 10));
  const all = days.map((d) => session(`w${d}`, d, [['bench', sets], ['row', sets]]));
  await push({
    workouts: all.flatMap((s) => s.workouts),
    workout_exercises: all.flatMap((s) => s.workout_exercises),
    sets: all.flatMap((s) => s.sets),
  });
});

test('ver 7 días solo lee los entrenos de ese periodo', async () => {
  expect(await rowsRead('/api/analytics/overview?range=7d&today=2026-12-16')).toBeLessThan(500);
});

test('abrir el historial solo lee los entrenos de la página', async () => {
  expect(await rowsRead('/api/workouts?limit=10')).toBeLessThan(400);
});

// ---------- Con varios usuarios ----------

test('los datos de los demás no encarecen mis consultas', async () => {
  const paths = ['/api/analytics/overview?range=7d&today=2026-12-16', '/api/workouts?limit=10', '/api/exercises/bench/last',
    '/api/analytics/exercises/bench?range=30d&today=2026-12-16', '/api/export?format=json', '/api/export?format=csv'];
  const before = [];
  for (const path of paths) before.push(await rowsRead(path));

  // Otra persona con los mismos ids y otro tanto de datos, copiado tal cual
  await env.DB.prepare("INSERT INTO users (id, name, created_at) VALUES ('otro', 'Otro', 0)").run();
  for (const table of ['exercises', 'workouts', 'workout_exercises', 'sets']) {
    const { results } = await env.DB.prepare(`SELECT name FROM pragma_table_info('${table}') WHERE name <> 'user_id'`).all<{ name: string }>();
    const columns = results.map((c) => c.name).join(', ');
    await env.DB.prepare(`INSERT INTO ${table} (user_id, ${columns}) SELECT 'otro', ${columns} FROM ${table} WHERE user_id = 'admin'`).run();
  }

  for (const [i, path] of paths.entries()) expect(await rowsRead(path), path).toBeLessThanOrEqual(before[i]! * 1.02);
});

// Medido en la versión de un solo usuario: 811 y 732 filas
test('la progresión de un ejercicio y "última vez" cuestan lo mismo que con un solo usuario', async () => {
  expect(await rowsRead('/api/exercises/bench/last')).toBeLessThan(900);
  expect(await rowsRead('/api/analytics/exercises/bench?range=30d&today=2026-12-16')).toBeLessThan(800);
});

test('sincronizar sin novedades casi no lee filas', async () => {
  let { cursor, has_more } = await push({});
  while (has_more) ({ cursor, has_more } = (await api('POST', '/api/sync', { cursor, changes: {} })).data);
  let rows = 0;
  const DB = { ...env.DB, prepare: (sql: string) => env.DB.prepare(sql), batch: async (list: any[]) => {
    const r = await env.DB.batch(list);
    rows += r.reduce((sum, x) => sum + x.meta.rows_read, 0);
    return r;
  } };
  const res = await worker.fetch(new Request('https://gym.test/api/sync', { method: 'POST', headers: { 'X-API-KEY': KEY }, body: JSON.stringify({ cursor, changes: {} }) }) as any, { ...env, DB: DB as any });
  expect(res.status).toBe(200);
  expect(rows).toBeLessThan(40);
});
