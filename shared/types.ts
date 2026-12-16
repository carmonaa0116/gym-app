/** Tipos comunes al Worker y al frontend. Reflejan db/schema.sql. */

export type TrackingType = 'weight_reps' | 'bodyweight_reps' | 'time';
export type SetType = 'warmup' | 'working' | 'drop' | 'failure';

/** Columnas de sincronización. Los tiempos son milisegundos epoch. */
interface Synced {
  updated_at: number;
  synced_at?: number;
  deleted_at?: number | null;
}

export interface MuscleGroup extends Omit<Synced, 'deleted_at'> {
  id: string;
  name: string;
  sort_order: number;
  sets_maintenance: number;
  sets_optimal_min: number;
  sets_optimal_max: number;
}

export interface SecondaryMuscle {
  muscle_id: string;
  factor: number;
}

export interface Exercise extends Synced {
  id: string;
  name: string;
  primary_muscle: string;
  secondary_muscles: SecondaryMuscle[];
  tracking_type: TrackingType;
  weight_step: number;
  bar_weight: number | null;
  default_rest_sec: number;
  bodyweight_pct: number;
  notes: string | null;
  archived_at: number | null;
  created_at: number;
}

export interface Routine extends Synced {
  id: string;
  name: string;
  notes: string | null;
  sort_order: number;
  archived_at: number | null;
  created_at: number;
}

export interface RoutineExercise extends Synced {
  id: string;
  routine_id: string;
  exercise_id: string;
  position: number;
  superset_group: number | null;
  target_sets: number;
  rep_min: number | null;
  rep_max: number | null;
  target_rir: number | null;
  rest_sec: number | null;
  notes: string | null;
}

export interface Workout extends Synced {
  id: string;
  routine_id: string | null;
  name: string;
  /** Día local 'YYYY-MM-DD' */
  local_date: string;
  started_at: number;
  ended_at: number | null;
  bodyweight_kg: number | null;
  notes: string | null;
}

export interface WorkoutExercise extends Synced {
  id: string;
  workout_id: string;
  exercise_id: string;
  position: number;
  superset_group: number | null;
  rest_sec: number | null;
  notes: string | null;
}

export interface WorkoutSet extends Synced {
  id: string;
  workout_exercise_id: string;
  position: number;
  set_type: SetType;
  weight_kg: number | null;
  reps: number | null;
  duration_sec: number | null;
  rir: number | null;
  completed_at: number | null;
}

export interface Setting extends Omit<Synced, 'deleted_at'> {
  key: string;
  /** Texto JSON */
  value: string;
}

/** Documentos anidados que usan los endpoints CRUD */
export type RoutineDoc = Routine & { exercises: RoutineExercise[] };
export type WorkoutDoc = Workout & { exercises: (WorkoutExercise & { sets: WorkoutSet[] })[] };

export interface TableRows {
  muscle_groups: MuscleGroup;
  exercises: Exercise;
  routines: Routine;
  routine_exercises: RoutineExercise;
  workouts: Workout;
  workout_exercises: WorkoutExercise;
  sets: WorkoutSet;
  settings: Setting;
}

export type TableName = keyof TableRows;
export type Changes = { [T in TableName]?: TableRows[T][] };

/** Última fila recibida de cada tabla: [synced_at, id]. El móvil lo guarda y lo devuelve sin tocarlo. */
export type SyncCursor = Partial<Record<TableName, [number, string]>>;

export interface SyncRequest {
  cursor?: SyncCursor;
  changes?: Changes;
}

export interface SyncResponse {
  cursor: SyncCursor;
  changes: Changes;
  /** true = quedan páginas: volver a llamar con el nuevo cursor */
  has_more: boolean;
}

export type Range = '7d' | '30d' | '90d' | 'all';
export type VolumeStatus = 'insufficient' | 'maintenance' | 'optimal' | 'excessive';

export interface Overview {
  range: Range;
  from: string | null;
  to: string;
  /** Solo semanas y músculos con trabajo. `week` es su primer día (lunes o domingo, según el ajuste). */
  weekly: { week: string; muscle_id: string; sets: number; tonnage_kg: number }[];
  /** Todos los músculos, también los que están a cero */
  muscles: {
    muscle_id: string;
    name: string;
    sets: number;
    tonnage_kg: number;
    share_pct: number;
    weekly_avg: number;
    status: VolumeStatus;
  }[];
  sessions: {
    workout_id: string;
    name: string;
    local_date: string;
    duration_sec: number | null;
    sets: number;
    tonnage_kg: number;
  }[];
}

export interface ExerciseProgress {
  exercise_id: string;
  name: string;
  points: {
    workout_id: string;
    local_date: string;
    top_weight_kg: number;
    e1rm_kg: number | null;
    tonnage_kg: number;
    sets: number;
  }[];
  best: { top_weight_kg: number | null; e1rm_kg: number | null };
}
