import { beforeEach, expect, test } from 'vitest';
import { api, exercise, push, resetDb, session } from './helpers';

beforeEach(async () => {
  await resetDb();
  await push({ exercises: [exercise('bench', 'chest', { name: 'Press "plano"; barra', secondary_muscles: [{ muscle_id: 'triceps' }] })] });
  await push(session('w1', '2026-12-14', [['bench', [['working', 82.5, 8], ['drop', 60, 12]]]]));
});

test('el JSON contiene todas las tablas y se descarga como fichero', async () => {
  const r = await api('GET', '/api/export?format=json');
  expect(r.headers.get('Content-Disposition')).toMatch(/attachment; filename="gym-\d{4}-\d\d-\d\d\.json"/);
  expect(r.data.version).toBe(1);
  expect(Object.fromEntries(Object.entries(r.data.tables).map(([k, v]) => [k, (v as any[]).length]))).toEqual({
    muscle_groups: 10, exercises: 1, routines: 0, routine_exercises: 0, workouts: 1, workout_exercises: 1, sets: 2, settings: 2,
  });
  expect(r.data.tables.exercises[0].secondary_muscles).toEqual([{ muscle_id: 'triceps', factor: 0.5 }]);
});

test('el JSON exportado sirve para restaurar una base vacía', async () => {
  const { data } = await api('GET', '/api/export?format=json');
  await resetDb();
  await push(data.tables);
  const again = await api('GET', '/api/export?format=json');
  const clean = (t: any) => JSON.parse(JSON.stringify(t, (k, v) => (k === 'synced_at' ? undefined : v)));
  expect(clean(again.data.tables)).toEqual(clean(data.tables));
});

test('la exportación no deja fuera filas cuando hay muchas', async () => {
  await push(session('w2', '2026-12-15', [['bench', Array.from({ length: 2300 }, () => ['working', 60, 8] as [string, number, number])]]));
  const { data } = await api('GET', '/api/export?format=json');
  expect(new Set(data.tables.sets.map((s: any) => s.id)).size).toBe(2302);
});

test('el CSV tiene una fila por serie y se abre bien en Excel en español', async () => {
  const { data } = await api<string>('GET', '/api/export?format=csv');
  const lines = data.replace('﻿', '').trim().split('\r\n');
  expect(lines[0]).toBe('fecha;entreno;ejercicio;musculo;serie;tipo;peso_kg;reps;segundos;rir;carga_kg;tonelaje_kg;e1rm_kg');
  expect(lines[1]).toBe('2026-12-14;Push;"Press ""plano""; barra";Pecho;1;efectiva;82,5;8;;;82,5;660;104,5');
  expect(lines).toHaveLength(3);
});

test('formato desconocido da 400', async () => {
  expect((await api('GET', '/api/export?format=xml')).status).toBe(400);
});
