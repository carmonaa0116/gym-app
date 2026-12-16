/** Exportación desde la copia del móvil: sin límite de tiempo ni de tamaño. */
import type { Exercise, MuscleGroup, Workout, WorkoutExercise, WorkoutSet } from '../../shared/types';
import { flattenSets } from '../../shared/metrics';
import { localDay } from '../lib/format';
import { db as defaultDb, SYNC_TABLES, type GymDB } from './db';

export interface Tables { muscles: MuscleGroup[]; exercises: Exercise[]; workouts: Workout[]; workoutExercises: WorkoutExercise[]; sets: WorkoutSet[] }

const SET_TYPE_ES: Record<string, string> = { warmup: 'calentamiento', working: 'efectiva', drop: 'drop-set', failure: 'al fallo' };

/** Coma decimal y sin ceros sobrantes, como espera Excel en español */
function num(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined) return '';
  const f = 10 ** decimals;
  return String(Math.round(n * f) / f).replace('.', ',');
}
const text = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

export const CSV_HEADER = ['fecha', 'entreno', 'ejercicio', 'musculo', 'serie', 'tipo', 'peso_kg', 'reps', 'segundos', 'rir', 'carga_kg', 'tonelaje_kg', 'e1rm_kg'];

/** Una fila por serie hecha, ordenadas por entreno, ejercicio y serie (igual que /api/export?format=csv) */
export function buildCsv(t: Tables): string {
  const metrics = new Map(flattenSets(t).map((m) => [m.id, m]));
  const muscles = new Map(t.muscles.map((m) => [m.id, m.name]));
  const exercises = new Map(t.exercises.map((e) => [e.id, e]));
  const workouts = t.workouts.filter((w) => !w.deleted_at).sort((a, b) => a.started_at - b.started_at || (a.id < b.id ? -1 : 1));
  const entries = Map.groupBy(t.workoutExercises.filter((e) => !e.deleted_at), (e) => e.workout_id);
  const sets = Map.groupBy(t.sets.filter((s) => !s.deleted_at), (s) => s.workout_exercise_id);

  const lines: string[] = [CSV_HEADER.join(';')];
  for (const w of workouts) {
    for (const entry of (entries.get(w.id) ?? []).sort((a, b) => a.position - b.position)) {
      const e = exercises.get(entry.exercise_id);
      if (!e) continue;
      for (const s of (sets.get(entry.id) ?? []).sort((a, b) => a.position - b.position)) {
        const m = metrics.get(s.id);
        if (!m) continue; // series sin completar
        lines.push([
          w.local_date, text(w.name), text(e.name), text(muscles.get(e.primary_muscle) ?? ''), String(s.position + 1), SET_TYPE_ES[s.set_type] ?? '',
          num(s.weight_kg), num(s.reps), num(s.duration_sec), num(s.rir), num(m.load_kg), num(m.tonnage_kg), num(m.e1rm_kg, 1),
        ].join(';'));
      }
    }
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** Copia completa y restaurable: incluye los borrados (marcados), igual que el servidor, para no resucitar nada al restaurar */
export async function buildJson(db: GymDB = defaultDb): Promise<string> {
  const tables: Record<string, unknown[]> = {};
  for (const name of SYNC_TABLES) {
    tables[name] = (await db.table(name).toArray()).map(({ dirty: _d, ...row }) => row);
  }
  return JSON.stringify({ version: 1, exported_at: Date.now(), tables });
}

export async function loadTables(db: GymDB = defaultDb): Promise<Tables> {
  const [muscles, exercises, workouts, workoutExercises, sets] = await Promise.all([
    db.muscle_groups.toArray(), db.exercises.toArray(), db.workouts.toArray(), db.workout_exercises.toArray(), db.sets.toArray(),
  ]);
  return { muscles, exercises, workouts, workoutExercises, sets };
}

/** En el iPhone abre la hoja de compartir (Guardar en Archivos, AirDrop, correo…); en el resto descarga el archivo. */
export async function saveFile(content: string, format: 'json' | 'csv'): Promise<'shared' | 'downloaded'> {
  const name = `gym-${localDay()}.${format}`;
  const type = format === 'json' ? 'application/json' : 'text/csv';
  const file = new File([content], name, { type });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    }
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return 'shared'; // el usuario cerró la hoja
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
