import { env } from 'cloudflare:workers';
import { beforeEach, expect, test } from 'vitest';
import { api, at, exercise, push, resetDb, session } from './helpers';
import worker from '../worker/worker';
import { errorResponse } from '../worker/lib/http';

beforeEach(resetDb);

const bench = () => push({ exercises: [exercise('bench', 'chest')] });

test('rechaza peticiones sin clave', async () => {
  expect((await api('GET', '/api/health', undefined, null)).status).toBe(401);
});

test('rechaza una clave incorrecta', async () => {
  expect((await api('GET', '/api/health', undefined, 'otra')).status).toBe(401);
});

test('acepta la clave correcta', async () => {
  expect((await api('GET', '/api/health')).status).toBe(200);
});

test('ruta desconocida devuelve 404 en JSON', async () => {
  const r = await api('GET', '/api/nada');
  expect(r.status).toBe(404);
  expect(r.data.error.code).toBe('not_found');
});

test('un móvil nuevo recibe el catálogo inicial', async () => {
  const r = await api('POST', '/api/sync', { cursor: {}, changes: {} });
  expect(r.data.changes.muscle_groups).toHaveLength(10);
  expect(r.data.changes.settings).toHaveLength(2);
  expect(r.data.has_more).toBe(false);
});

test('guarda un entreno completo en un solo envío', async () => {
  await push({ exercises: [exercise('bench', 'chest')], ...session('w1', '2026-12-14', [['bench', [['working', 80, 8]]]]) });
  const row = await env.DB.prepare('SELECT weight_kg, reps FROM sets').first();
  expect(row).toEqual({ weight_kg: 80, reps: 8 });
});

test('reenviar el mismo lote no duplica ni reescribe', async () => {
  const batch = { exercises: [exercise('bench', 'chest')] };
  await push(batch);
  const before = await env.DB.prepare('SELECT * FROM exercises').all();
  await push(batch);
  expect((await env.DB.prepare('SELECT * FROM exercises').all()).results).toEqual(before.results);
});

test('una versión antigua no pisa la nueva', async () => {
  await push({ exercises: [exercise('bench', 'chest', { name: 'Nuevo', updated_at: 10 })] });
  await push({ exercises: [exercise('bench', 'chest', { name: 'Viejo', updated_at: 5 })] });
  expect(await env.DB.prepare('SELECT name FROM exercises').first('name')).toBe('Nuevo');
});

test('con el mismo id repetido en un lote gana la última versión', async () => {
  await push({ exercises: [
    exercise('bench', 'chest', { name: 'A', updated_at: 1 }),
    exercise('bench', 'chest', { name: 'B', updated_at: 2 }),
  ] });
  expect(await env.DB.prepare('SELECT name FROM exercises').first('name')).toBe('B');
});

test('editar un entreno conserva sus series', async () => {
  await bench();
  const s = session('w1', '2026-12-14', [['bench', [['working', 80, 8]]]]);
  await push(s);
  await push({ workouts: [{ ...s.workouts[0], name: 'Otro', updated_at: at('2026-12-15') }] });
  expect(await env.DB.prepare('SELECT count(*) n FROM sets').first('n')).toBe(1);
});

test('el cursor solo trae lo que ha cambiado desde la última vez', async () => {
  const first = await bench();
  const again = await api('POST', '/api/sync', { cursor: first.cursor, changes: {} });
  expect(again.data.changes).toEqual({});
  await push({ exercises: [exercise('squat', 'quads')] });
  const next = await api('POST', '/api/sync', { cursor: first.cursor, changes: {} });
  expect(next.data.changes.exercises.map((e: any) => e.id)).toEqual(['squat']);
});

test('un cambio hecho justo después de sincronizar nunca se pierde, aunque el reloj del servidor no avance', async () => {
  // Otra fila ya lleva un sello futuro: el nuevo sello tiene que ser mayor
  await bench();
  await env.DB.prepare('UPDATE exercises SET synced_at = 9999999999999').run();
  const { data } = await api('POST', '/api/sync', { cursor: {}, changes: {} });
  await push({ exercises: [exercise('aaa', 'quads')] });
  const next = await api('POST', '/api/sync', { cursor: data.cursor, changes: {} });
  expect(next.data.changes.exercises.map((e: any) => e.id)).toEqual(['aaa']);
});

test('un móvil nuevo recupera todo por páginas, sin huecos ni repetidos', async () => {
  await bench();
  const sets = Array.from({ length: 1100 }, () => ['working', 60, 8] as [string, number, number]);
  await push(session('w1', '2026-12-14', [['bench', sets]]));
  const seen: string[] = [];
  let cursor = {}, more = true, calls = 0;
  while (more) {
    const { data } = await api('POST', '/api/sync', { cursor, changes: {} });
    seen.push(...(data.changes.sets ?? []).map((s: any) => s.id));
    cursor = data.cursor; more = data.has_more; calls++;
  }
  expect(calls).toBeGreaterThan(1);
  expect(seen).toHaveLength(1100);
  expect(new Set(seen).size).toBe(1100);
});

test('los borrados se propagan', async () => {
  const { cursor } = await bench();
  await push({ exercises: [exercise('bench', 'chest', { updated_at: 2, deleted_at: 2 })] });
  const next = await api('POST', '/api/sync', { cursor, changes: {} });
  expect(next.data.changes.exercises[0].deleted_at).toBe(2);
});

test('los músculos secundarios viajan con el ejercicio', async () => {
  await push({ exercises: [exercise('bench', 'chest', { secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }, { muscle_id: 'shoulders' }] })] });
  const r = await api('POST', '/api/sync', { cursor: {}, changes: {} });
  expect(r.data.changes.exercises[0].secondary_muscles).toEqual([
    { muscle_id: 'shoulders', factor: 0.5 }, { muscle_id: 'triceps', factor: 0.5 },
  ]);
});

test('una versión antigua tampoco pisa los músculos secundarios', async () => {
  await push({ exercises: [exercise('bench', 'chest', { updated_at: 10, secondary_muscles: [{ muscle_id: 'triceps' }] })] });
  await push({ exercises: [exercise('bench', 'chest', { updated_at: 5, secondary_muscles: [] })] });
  expect(await env.DB.prepare('SELECT count(*) n FROM exercise_secondary_muscles').first('n')).toBe(1);
});

test('una fila inválida rechaza el lote entero y dice qué falla', async () => {
  const r = await api('POST', '/api/sync', { cursor: {}, changes: {
    exercises: [exercise('ok', 'chest'), exercise('mal', 'chest', { tracking_type: 'otro' })],
  } });
  expect(r.status).toBe(422);
  expect(r.data.error.message).toContain('tracking_type');
  expect(await env.DB.prepare('SELECT count(*) n FROM exercises').first('n')).toBe(0);
});

test('una serie de un entreno que no existe da 422', async () => {
  const r = await api('POST', '/api/sync', { cursor: {}, changes: { sets: [{ id: 's', workout_exercise_id: 'nope', position: 0, updated_at: 1 }] } });
  expect(r.status).toBe(422);
});

test('fila sin id o sin updated_at da 400', async () => {
  expect((await api('POST', '/api/sync', { changes: { exercises: [{ name: 'x', updated_at: 1 }] } })).status).toBe(400);
  expect((await api('POST', '/api/sync', { changes: { exercises: [{ id: 'x', name: 'x' }] } })).status).toBe(400);
});

test('tabla desconocida da 400', async () => {
  expect((await api('POST', '/api/sync', { changes: { usuarios: [] } })).status).toBe(400);
});

test('JSON roto da 400', async () => {
  expect((await api('POST', '/api/sync', '{mal')).status).toBe(400);
});

test('un lote demasiado grande da 413', async () => {
  expect((await api('POST', '/api/sync', JSON.stringify({ relleno: 'x'.repeat(1_100_000) }))).status).toBe(413);
});

test('acentos, comillas y emoji se guardan tal cual', async () => {
  const name = `Extensión "francesa" d'Alba 💪; DROP TABLE sets`;
  await push({ exercises: [exercise('raro', 'triceps', { name })] });
  expect(await env.DB.prepare('SELECT name FROM exercises').first('name')).toBe(name);
});

test('quitar un músculo secundario en el móvil lo quita en el servidor', async () => {
  await push({ exercises: [exercise('bench', 'chest', { secondary_muscles: [{ muscle_id: 'triceps' }] })] });
  await push({ exercises: [exercise('bench', 'chest', { updated_at: 2, secondary_muscles: [] })] });
  expect(await env.DB.prepare('SELECT count(*) n FROM exercise_secondary_muscles').first('n')).toBe(0);
});

test('repeticiones con decimales dan 422 con el campo culpable', async () => {
  await bench();
  const r = await api('POST', '/api/sync', { changes: session('w1', '2026-12-14', [['bench', [['working', 80, 7.5]]]]) });
  expect(r.status).toBe(422);
  expect(r.data.error.message).toContain('reps');
});

test('si falta configurar API_KEY la API queda cerrada', async () => {
  const res = await worker.fetch(new Request('https://gym.test/api/health') as any, { ...env, API_KEY: '' });
  expect(res.status).toBe(500);
});

test('agotar el límite diario de D1 da un 503 explicado', async () => {
  const res = errorResponse(new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."));
  expect(res.status).toBe(503);
});
