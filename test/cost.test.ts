import { env } from 'cloudflare:workers';
import { beforeEach, expect, test } from 'vitest';
import worker from '../worker/worker';
import { exercise, KEY, push, resetDb, session } from './helpers';

/** Ejecuta un GET contando las filas que D1 lee: es lo que limita el plan gratuito. */
async function rowsRead(path: string): Promise<number> {
  let rows = 0;
  const count = (r: any) => { rows += r.meta.rows_read; return r; };
  const wrap = (s: any): any => ({
    raw: s,
    bind: (...args: unknown[]) => wrap(s.bind(...args)),
    all: async () => count(await s.all()),
    first: async () => count(await s.all()).results[0] ?? null,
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
