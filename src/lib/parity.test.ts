/**
 * shared/metrics.ts (la app, sin red) tiene que dar EXACTAMENTE lo mismo que las vistas SQL
 * del Worker. Se rellenan datos variados, se sincronizan y se comparan los dos cálculos.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { FriendProfile } from '../../shared/group';
import type { ExerciseProgress, Overview, Range } from '../../shared/types';
import { computeOverview, computeProgress, computeStats, shiftDay, type MetricsData } from '../../shared/metrics';
import { saveSetting, writeRows } from '../data/repo';
import { syncOnce } from '../data/sync';
import { baseUrl, cookie, entryRow, exerciseRow, freshDb, server, setRow, workoutRow } from '../data/testkit';

const TODAY = '2026-12-16'; // miércoles
const db = freshDb();
const ids = { bench: 'par-bench', row: 'par-row', pull: 'par-pullups', plank: 'par-plank', squat: 'par-squat' };

async function load(): Promise<MetricsData> {
  const [muscles, exercises, workouts, workoutExercises, sets] = await Promise.all([
    db.muscle_groups.toArray(), db.exercises.toArray(), db.workouts.toArray(), db.workout_exercises.toArray(), db.sets.toArray(),
  ]);
  return { muscles, exercises, workouts, workoutExercises, sets };
}

beforeAll(async () => {
  const types = ['working', 'working', 'working', 'warmup', 'drop', 'failure'] as const;
  const exercises = [
    exerciseRow(ids.bench, { name: 'Press banca', primary_muscle: 'chest', secondary_muscles: [{ muscle_id: 'triceps', factor: 0.5 }, { muscle_id: 'shoulders', factor: 0.5 }] }),
    exerciseRow(ids.row, { name: 'Remo', primary_muscle: 'back', secondary_muscles: [{ muscle_id: 'biceps', factor: 0.5 }] }),
    exerciseRow(ids.pull, { name: 'Dominadas', primary_muscle: 'back', tracking_type: 'bodyweight_reps', bodyweight_pct: 1, secondary_muscles: [{ muscle_id: 'biceps', factor: 0.25 }] }),
    exerciseRow(ids.plank, { name: 'Plancha', primary_muscle: 'core', tracking_type: 'time' }),
    exerciseRow(ids.squat, { name: 'Sentadilla', primary_muscle: 'quads', secondary_muscles: [{ muscle_id: 'glutes', factor: 0.5 }] }),
  ];
  const workouts: ReturnType<typeof workoutRow>[] = [];
  const entries: ReturnType<typeof entryRow>[] = [];
  const sets: ReturnType<typeof setRow>[] = [];

  // 70 sesiones repartidas en ~200 días, con semanas que cruzan lunes y días sin entrenar
  for (let i = 0; i < 70; i++) {
    const date = shiftDay(TODAY, -Math.floor(i * 2.9));
    const w = `par-w${i}`;
    workouts.push(workoutRow(w, date, { bodyweight_kg: i % 7 === 0 ? null : 78 + (i % 5), ended_at: i % 11 === 0 ? null : undefined }));
    [ids.bench, ids.row, ids.pull, ids.plank, ids.squat].forEach((ex, p) => {
      if ((i + p) % 4 === 3) return; // no todos los ejercicios en todas las sesiones
      const we = `par-we${i}-${p}`;
      entries.push(entryRow(we, w, ex, p));
      for (let s = 0; s < 4; s++) {
        const type = types[(i + s + p) % types.length]!;
        sets.push(setRow(`par-s${i}-${p}-${s}`, we, s, {
          set_type: type,
          weight_kg: ex === ids.plank ? null : ex === ids.pull ? (s === 2 ? 10 : null) : 40 + ((i * 3 + s * 5 + p) % 50),
          reps: ex === ids.plank ? null : 1 + ((i + s * 4 + p) % 16), // incluye 1 rep y más de 12
          duration_sec: ex === ids.plank ? 30 + s * 10 : null,
          completed_at: (i + s) % 9 === 0 ? null : 1_000 + s, // algunas series sin completar
          deleted_at: (i * 7 + s) % 31 === 0 ? 5 : null,
        }));
      }
    });
  }
  // un entreno borrado, que no debe contar
  workouts.push(workoutRow('par-borrado', shiftDay(TODAY, -2), { deleted_at: 9 }));
  entries.push(entryRow('par-we-borrado', 'par-borrado', ids.bench));
  sets.push(setRow('par-s-borrado', 'par-we-borrado', 0, { weight_kg: 500, reps: 5 }));

  await writeRows({ exercises, workouts, workout_exercises: entries, sets }, db);
  await syncOnce({ db, baseUrl: baseUrl(), headers: cookie }); // sube los datos y baja los grupos musculares
});

describe('paridad de métricas: app contra Worker', () => {
  for (const range of ['7d', '30d', '90d', 'all'] as Range[]) {
    it(`resumen por músculo, ${range}`, async () => {
      const remote = await server<Overview>(`/api/analytics/overview?range=${range}&today=${TODAY}`);
      const local = computeOverview(await load(), range, TODAY);
      expect(local).toEqual(remote);
      expect(local.muscles.some((m) => m.sets > 0)).toBe(true); // los datos de prueba tienen que contar algo
    });
  }

  for (const [name, id] of Object.entries(ids)) {
    for (const range of ['30d', 'all'] as Range[]) {
      it(`progresión de ${name}, ${range}`, async () => {
        const remote = await server<ExerciseProgress>(`/api/analytics/exercises/${id}?range=${range}&today=${TODAY}`);
        const local = computeProgress(await load(), id, range, TODAY);
        expect(local).toEqual(remote);
      });
    }
  }

  it('un día cualquiera de la semana (lunes) también coincide', async () => {
    const monday = '2026-12-14';
    const remote = await server<Overview>(`/api/analytics/overview?range=7d&today=${monday}`);
    expect(computeOverview(await load(), '7d', monday)).toEqual(remote);
  });

  it('con la semana empezando en domingo también coincide', async () => {
    const sync = () => syncOnce({ db, baseUrl: baseUrl(), headers: cookie });
    await saveSetting('week_start', 'sunday', db);
    await sync();
    try {
      const remote = await server<Overview>(`/api/analytics/overview?range=90d&today=${TODAY}`);
      const local = computeOverview(await load(), '90d', TODAY, 'sunday');
      expect(local).toEqual(remote);
      expect(new Date(local.weekly[0]!.week).getUTCDay()).toBe(0);
    } finally {
      await saveSetting('week_start', 'monday', db);
      await sync();
    }
  });

  it('mi perfil y el que ven los demás dan los mismos números', async () => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
    const seen = await server<FriendProfile>('/api/group/jefe');
    const mine = computeStats(await load(), today);
    expect([mine.workouts, mine.streak]).toEqual([seen.workouts, seen.streak]);
    const bench = (list: { exercise: string; e1rm_kg: number | null }[]) => list.find((r) => r.exercise === 'Press banca')!.e1rm_kg;
    expect(bench(mine.records)).toBe(bench(seen.records));
    expect(mine.tonnage_kg).toBeGreaterThan(seen.tonnage_kg); // el mío cuenta también mi peso en las dominadas
  });
});

describe('exportación local', () => {
  it('el CSV del móvil es idéntico al del servidor', async () => {
    const { buildCsv, loadTables } = await import('../data/export');
    // fetch().text() descarta el BOM al decodificar: se lee en bruto para compararlo también
    const raw = await fetch(`${baseUrl()}/api/export?format=csv`, { headers: cookie() }).then((r) => r.arrayBuffer());
    const remote = new TextDecoder('utf-8', { ignoreBOM: true }).decode(raw);
    const local = buildCsv(await loadTables(db));
    expect(local.split('\r\n').length).toBeGreaterThan(200);
    expect(local).toBe(remote);
  });

  it('el JSON local tiene las mismas filas que el del servidor', async () => {
    const { buildJson } = await import('../data/export');
    const remote = await server<{ tables: Record<string, any[]> }>('/api/export?format=json');
    const local = JSON.parse(await buildJson(db)) as { tables: Record<string, any[]> };
    for (const [table, rows] of Object.entries(remote.tables)) {
      expect(local.tables[table]!.length, table).toBe(rows.length);
    }
  });
});
