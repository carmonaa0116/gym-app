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

export const db = new GymDB();

/** Mismo orden que el Worker: padres antes que hijos */
export const SYNC_TABLES: TableName[] = [
  'muscle_groups', 'exercises', 'routines', 'routine_exercises', 'workouts', 'workout_exercises', 'sets', 'settings',
];

export const pkOf = (table: TableName) => (table === 'settings' ? 'key' : 'id');
