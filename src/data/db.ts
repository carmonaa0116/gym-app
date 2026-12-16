import Dexie, { type Table } from 'dexie';
import type {
  Exercise, MuscleGroup, Routine, RoutineExercise, Setting, TableName, Workout, WorkoutExercise, WorkoutSet,
} from '../../shared/types';

/** Cada fila local lleva `dirty = 1` mientras no esté confirmada por el servidor. */
export type Local<T> = T & { dirty: 0 | 1 };

export class GymDB extends Dexie {
  muscle_groups!: Table<Local<MuscleGroup>, string>;
  exercises!: Table<Local<Exercise>, string>;
  routines!: Table<Local<Routine>, string>;
  routine_exercises!: Table<Local<RoutineExercise>, string>;
  workouts!: Table<Local<Workout>, string>;
  workout_exercises!: Table<Local<WorkoutExercise>, string>;
  sets!: Table<Local<WorkoutSet>, string>;
  settings!: Table<Local<Setting>, string>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor(name = 'gym') {
    super(name);
    this.version(1).stores({
      muscle_groups: 'id, dirty',
      exercises: 'id, primary_muscle, dirty',
      routines: 'id, dirty',
      routine_exercises: 'id, routine_id, dirty',
      workouts: 'id, local_date, started_at, dirty',
      workout_exercises: 'id, workout_id, exercise_id, dirty',
      sets: 'id, workout_exercise_id, dirty',
      settings: 'key, dirty',
      meta: 'key',
    });
  }
}

/** Base de la versión de un solo usuario. Solo se lee para pasar sus datos a la cuenta. */
export const LEGACY_DB = 'gym';
export const dbNameFor = (userId: string) => `gym-${userId}`;

/**
 * Base abierta ahora mismo: una por usuario, para que sus datos nunca se mezclen. La cambia
 * openDb() al entrar; quien importa `db` ve siempre la actual.
 */
export let db = new GymDB(LEGACY_DB);
let deleted = false;

export function openDb(name: string): GymDB {
  if (db.name !== name || deleted) db = new GymDB(name);
  deleted = false;
  return db;
}

/** Borra la base abierta. Lo que aún intente escribir en ella falla: no puede resucitarla. */
export async function deleteOpenDb(): Promise<void> {
  deleted = true;
  db.close();
  await Dexie.delete(db.name);
}

/** Mismo orden que el Worker: padres antes que hijos */
export const SYNC_TABLES: TableName[] = [
  'muscle_groups', 'exercises', 'routines', 'routine_exercises', 'workouts', 'workout_exercises', 'sets', 'settings',
];

export const pkOf = (table: TableName) => (table === 'settings' ? 'key' : 'id');
