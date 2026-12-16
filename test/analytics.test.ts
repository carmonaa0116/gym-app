import { beforeEach, expect, test } from 'vitest';
import { api, exercise, push, resetDb, session } from './helpers';

beforeEach(async () => {
  await resetDb();
  await push({ exercises: [
    exercise('bench', 'chest', { secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }] }),
    exercise('pullup', 'back', { tracking_type: 'bodyweight_reps', bodyweight_pct: 1 }),
    exercise('plank', 'core', { tracking_type: 'time' }),
  ] });
});

const overview = async (q: string) => (await api('GET', `/api/analytics/overview?today=2026-12-16&${q}`)).data;
const muscle = (d: any, id: string) => d.muscles.find((m: any) => m.muscle_id === id);

test('solo cuentan como series las efectivas y al fallo; el secundario suma la mitad', async () => {
  await push(session('w', '2026-12-15', [['bench', [['warmup', 40, 10], ['working', 80, 8], ['failure', 80, 6], ['drop', 60, 10]]]]));
  const d = await overview('range=7d');
  expect(muscle(d, 'chest').sets).toBe(2);
  expect(muscle(d, 'triceps').sets).toBe(1);
});

test('el tonelaje excluye calentamiento, incluye drop-set y no se duplica en secundarios', async () => {
  await push(session('w', '2026-12-15', [['bench', [['warmup', 40, 10], ['working', 80, 8], ['drop', 60, 10]]]]));
  const d = await overview('range=7d');
  expect(muscle(d, 'chest').tonnage_kg).toBe(1240);
  expect(muscle(d, 'triceps').tonnage_kg).toBe(0);
  expect(d.sessions).toEqual([expect.objectContaining({ workout_id: 'w', local_date: '2026-12-15', tonnage_kg: 1240, duration_sec: 3600 })]);
});

test('las semanas van de lunes a domingo', async () => {
  await push(session('dom', '2026-12-13', [['bench', [['working', 80, 8]]]]));
  await push(session('lun', '2026-12-14', [['bench', [['working', 80, 8], ['working', 80, 8]]]]));
  const d = await overview('range=30d');
  expect(d.weekly.filter((w: any) => w.muscle_id === 'chest')).toEqual([
    { week: '2026-12-07', muscle_id: 'chest', sets: 1, tonnage_kg: 640 },
    { week: '2026-12-14', muscle_id: 'chest', sets: 2, tonnage_kg: 1280 },
  ]);
});

test('con la semana empezando en domingo, el domingo abre semana y no la cierra', async () => {
  await push({ settings: [{ key: 'week_start', value: '"sunday"', updated_at: 5 }] });
  await push(session('sab', '2026-12-12', [['bench', [['working', 80, 8]]]]));
  await push(session('dom', '2026-12-13', [['bench', [['working', 80, 8]]]]));
  await push(session('lun', '2026-12-14', [['bench', [['working', 80, 8]]]]));
  const d = await overview('range=30d');
  expect(d.weekly.filter((w: any) => w.muscle_id === 'chest').map((w: any) => [w.week, w.sets])).toEqual([['2026-12-06', 1], ['2026-12-13', 2]]);
});

test('el rango de 7 días incluye hoy y los 6 anteriores', async () => {
  await push(session('dentro', '2026-12-10', [['bench', [['working', 80, 8]]]]));
  await push(session('fuera', '2026-12-09', [['bench', [['working', 80, 8]]]]));
  const d = await overview('range=7d');
  expect(d.sessions.map((s: any) => s.workout_id)).toEqual(['dentro']);
  expect(muscle(d, 'chest').sets).toBe(1);
});

test('la primera semana de la gráfica sale entera aunque el rango empiece a mitad', async () => {
  // 7 días desde el 10 (jueves): la semana del 7 debe incluir también el martes 8
  await push(session('mar', '2026-12-08', [['bench', [['working', 80, 8]]]]));
  await push(session('jue', '2026-12-10', [['bench', [['working', 80, 8]]]]));
  const d = await overview('range=7d');
  expect(d.weekly.find((w: any) => w.week === '2026-12-07' && w.muscle_id === 'chest').sets).toBe(2);
});

test('la distribución suma 100 y lista los músculos a cero', async () => {
  await push(session('w', '2026-12-15', [['bench', [['working', 80, 8], ['working', 80, 8]]], ['pullup', [['working', 0, 8]]]], { bodyweight_kg: 80 }));
  const d = await overview('range=7d');
  expect(muscle(d, 'chest').share_pct).toBe(50);
  expect(muscle(d, 'calves')).toMatchObject({ sets: 0, share_pct: 0, status: 'insufficient' });
  expect(d.muscles.reduce((a: number, m: any) => a + m.share_pct, 0)).toBeCloseTo(100, 0);
});

test('clasifica el volumen semanal según los umbrales', async () => {
  const many = (n: number) => Array.from({ length: n }, () => ['working', 80, 8] as [string, number, number]);
  await push(session('w', '2026-12-15', [['bench', many(12)], ['pullup', many(21)]]));
  const d = await overview('range=7d');
  expect(muscle(d, 'chest')).toMatchObject({ weekly_avg: 12, status: 'optimal' });
  expect(muscle(d, 'triceps')).toMatchObject({ weekly_avg: 6, status: 'maintenance' });
  expect(muscle(d, 'back')).toMatchObject({ weekly_avg: 21, status: 'excessive' });
});

test('quien empezó hace dos semanas no ve la media diluida en 90 días', async () => {
  await push(session('a', '2026-12-03', [['bench', [['working', 80, 8], ['working', 80, 8]]]]));
  await push(session('b', '2026-12-16', [['bench', [['working', 80, 8], ['working', 80, 8]]]]));
  expect(muscle(await overview('range=90d'), 'chest').weekly_avg).toBe(2);
});

test('sin datos responde vacío y no falla', async () => {
  const d = await overview('range=all');
  expect(d.sessions).toEqual([]);
  expect(d.weekly).toEqual([]);
  expect(d.muscles).toHaveLength(10);
  expect(muscle(d, 'chest')).toMatchObject({ sets: 0, share_pct: 0, weekly_avg: 0 });
});

test('un entreno borrado no cuenta', async () => {
  await push(session('w', '2026-12-15', [['bench', [['working', 80, 8]]]]));
  await api('DELETE', '/api/workouts/w');
  expect(muscle(await overview('range=7d'), 'chest').sets).toBe(0);
});

test('rango o fecha no válidos dan 400', async () => {
  expect((await api('GET', '/api/analytics/overview?range=5d')).status).toBe(400);
  expect((await api('GET', '/api/analytics/overview?today=16/12/2026')).status).toBe(400);
  expect((await api('GET', '/api/analytics/overview?today=2026-13-45')).status).toBe(400);
});

test('sin parámetros usa 30 días hasta hoy en Madrid', async () => {
  const { data } = await api('GET', '/api/analytics/overview');
  expect(data.range).toBe('30d');
  expect(data.to).toBe(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date()));
});

test('progresión: peso máximo y 1RM por sesión, con Epley', async () => {
  await push(session('a', '2026-12-08', [['bench', [['working', 80, 8], ['working', 85, 1]]]]));
  await push(session('b', '2026-12-15', [['bench', [['working', 85, 6], ['working', 60, 20]]]]));
  const { data } = await api('GET', '/api/analytics/exercises/bench?range=30d&today=2026-12-16');
  expect(data.points).toEqual([
    { workout_id: 'a', local_date: '2026-12-08', top_weight_kg: 85, e1rm_kg: 101.3, tonnage_kg: 725, sets: 2 },
    { workout_id: 'b', local_date: '2026-12-15', top_weight_kg: 85, e1rm_kg: 102, tonnage_kg: 1710, sets: 2 },
  ]);
  expect(data.best).toEqual({ top_weight_kg: 85, e1rm_kg: 102 });
});

test('las dominadas suman el peso corporal al lastre', async () => {
  await push(session('a', '2026-12-15', [['pullup', [['working', 10, 6]]]], { bodyweight_kg: 80 }));
  const { data } = await api('GET', '/api/analytics/exercises/pullup?range=all&today=2026-12-16');
  expect(data.points[0]).toMatchObject({ top_weight_kg: 90, e1rm_kg: 108, tonnage_kg: 540 });
});

test('progresión de un ejercicio que no existe da 404', async () => {
  expect((await api('GET', '/api/analytics/exercises/nope')).status).toBe(404);
});
