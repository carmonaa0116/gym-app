import { env } from 'cloudflare:workers';
import { beforeEach, expect, test } from 'vitest';
import first from '../db/migrations/0001_usuarios.sql?raw';
import second from '../db/migrations/0002_perfiles.sql?raw';
import undo from '../db/vuelta-atras.sql?raw';
import v1 from './fixtures/schema-v1.sql?raw';
import { api, dropAll, resetDb, statements } from './helpers';

/** Todas, en orden, como se aplicarán en producción */
const migration = `${first}\n${second}`;
const DATA = ['exercises', 'exercise_secondary_muscles', 'routines', 'routine_exercises', 'workouts', 'workout_exercises', 'sets', 'settings'];
const run = (sql: string) => env.DB.batch(statements(sql).map((s) => env.DB.prepare(s)));
const rows = async (sql: string) => (await env.DB.prepare(sql).all<any>()).results;
const schemaNow = async () => (await rows("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE '_cf_%' ORDER BY type, name"))
  .map((r) => [r.type, r.name, r.sql.replace(/\s+/g, ' ')]);

/** Base de la versión anterior con datos de todo tipo: borrados, archivados, notas, huecos y acentos */
async function seedV1() {
  await dropAll();
  await run(v1);
  await run(`
    UPDATE muscle_groups SET sets_optimal_max = 16, updated_at = 50, synced_at = 60 WHERE id = 'chest';
    INSERT INTO exercises (id, name, primary_muscle, bar_weight, notes, created_at, updated_at, synced_at) VALUES ('base-press-banca', 'Press banca', 'chest', 20, 'Banco 3 💪', 1, 2, 3);
    INSERT INTO exercises (id, name, primary_muscle, tracking_type, bodyweight_pct, archived_at, created_at, updated_at, synced_at, deleted_at) VALUES ('dom', 'Dominadas', 'back', 'bodyweight_reps', 1, 9, 1, 2, 4, 10);
    INSERT INTO exercise_secondary_muscles VALUES ('base-press-banca', 'triceps', 0.5), ('base-press-banca', 'shoulders', 0.25);
    INSERT INTO routines (id, name, created_at, updated_at, synced_at, deleted_at) VALUES ('r1', 'Empuje', 1, 2, 3, NULL), ('r2', 'Borrada', 1, 2, 4, 5);
    INSERT INTO routine_exercises (id, routine_id, exercise_id, position, rep_min, rep_max, updated_at, synced_at) VALUES ('re1', 'r1', 'base-press-banca', 0, 6, 8, 2, 3), ('re2', 'r2', 'dom', 0, NULL, NULL, 2, 4);
    INSERT INTO workouts (id, routine_id, name, local_date, started_at, ended_at, bodyweight_kg, updated_at, synced_at) VALUES ('w1', 'r1', 'Empuje', '2026-12-14', 1000, 2000, 81.5, 2, 3), ('w2', NULL, 'Libre', '2026-12-15', 3000, NULL, NULL, 2, 4);
    INSERT INTO workout_exercises (id, workout_id, exercise_id, position, updated_at, synced_at) VALUES ('we1', 'w1', 'base-press-banca', 0, 2, 3), ('we2', 'w2', 'dom', 0, 2, 4);
    INSERT INTO sets (id, workout_exercise_id, position, weight_kg, reps, rir, completed_at, updated_at, synced_at) VALUES ('s1', 'we1', 0, 82.5, 8, 1.5, 1100, 2, 3), ('s2', 'we1', 1, 80, 7, NULL, 1200, 2, 3), ('s3', 'we2', 0, NULL, NULL, NULL, NULL, 2, 4);
    INSERT INTO settings (key, value, updated_at, synced_at) VALUES ('bodyweight_kg', '81.5', 5, 6)`);
}

beforeEach(seedV1);

test('la migración conserva todas las filas con sus valores', async () => {
  const before = Object.fromEntries(await Promise.all(DATA.map(async (t) => [t, await rows(`SELECT * FROM ${t} ORDER BY 1, 2`)] as const)));
  await run(migration);
  for (const table of DATA) {
    const after = (await rows(`SELECT * FROM ${table} ORDER BY 1, 2, 3`)).map(({ user_id, ...row }) => {
      expect(user_id).toBe('admin');
      return row;
    });
    expect(after, table).toEqual(before[table]);
  }
  expect(await rows("SELECT sets_optimal_max, updated_at, synced_at FROM v_muscle_groups WHERE user_id = 'admin' AND id = 'chest'"))
    .toEqual([{ sets_optimal_max: 16, updated_at: 50, synced_at: 60 }]);
});

test('una base migrada y una nueva tienen exactamente el mismo esquema', async () => {
  await run(migration);
  const migrated = await schemaNow();
  await resetDb();
  expect(migrated).toEqual(await schemaNow());
});

test('tras migrar no quedan relaciones rotas ni tablas antiguas', async () => {
  await run(migration);
  expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  expect(await rows("SELECT name FROM sqlite_schema WHERE name LIKE 'old%' OR name LIKE '%migration%'")).toEqual([]);
});

test('los análisis dan lo mismo antes y después', async () => {
  const sql = 'SELECT id, load_kg, tonnage_kg, e1rm_kg FROM v_set_metrics ORDER BY id';
  const before = await rows(sql);
  expect(before).toHaveLength(2);
  await run(migration);
  expect(await rows(sql)).toEqual(before);
});

test('aplicarla dos veces falla y no cambia nada', async () => {
  await run(migration);
  const before = await rows('SELECT * FROM sets');
  await expect(run(migration)).rejects.toThrow();
  expect(await rows('SELECT * FROM sets')).toEqual(before);
});

test('la vuelta atrás deja la base lista para restaurar la copia anterior', async () => {
  const before = await schemaNow();
  await run(migration);
  await run(undo);
  expect(await schemaNow()).toEqual([]);
  await seedV1();
  expect(await schemaNow()).toEqual(before);
});

test('si se pierde una fila al copiar, se detiene y la base queda como estaba', async () => {
  const broken = migration.replace('FROM old_sets;', "FROM old_sets WHERE id <> 's2';");
  expect(broken).not.toBe(migration);
  await expect(run(broken)).rejects.toThrow(/CHECK/);
  expect(await rows('SELECT id FROM sets ORDER BY id')).toEqual([{ id: 's1' }, { id: 's2' }, { id: 's3' }]);
});

test('si un valor cambia al copiar, también se detiene', async () => {
  const broken = migration.replace("SELECT 'admin', id, workout_exercise_id, position, set_type, weight_kg,", "SELECT 'admin', id, workout_exercise_id, position, set_type, weight_kg + 1,");
  expect(broken).not.toBe(migration);
  await expect(run(broken)).rejects.toThrow(/CHECK/);
});

test('el móvil ya instalado sigue sincronizando con su clave después de migrar', async () => {
  const { data: before } = { data: { workouts: [3, 'w1'] as [number, string] } };
  await run(migration);
  const r = await api('POST', '/api/sync', { cursor: before, changes: {} });
  expect(r.status).toBe(200);
  expect(r.data.changes.workouts.map((w: any) => w.id)).toEqual(['w2']);
});
