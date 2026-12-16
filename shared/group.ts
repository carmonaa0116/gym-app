/** Lo que un miembro del grupo puede ver de otro. Nada de peso corporal ni de notas. */
import type { AvatarColor } from './account';
import type { SecondaryMuscle, SetType, TrackingType } from './types';

export interface Member {
  /** null = perfil privado: solo se ven el nombre y el avatar */
  username: string | null;
  name: string;
  color: AvatarColor;
  me: boolean;
}

export interface SharedRecord {
  exercise: string;
  tracking_type: TrackingType;
  /** Peso de la barra o, con peso corporal, solo el lastre (+) o la ayuda (−) */
  weight_kg: number | null;
  /** Repeticiones con ese peso */
  reps: number | null;
  /** null con peso corporal: con él se podría calcular cuánto pesa esa persona */
  e1rm_kg: number | null;
}

export interface SharedSet { set_type: SetType; weight_kg: number | null; reps: number | null; duration_sec: number | null }

export interface SharedWorkout {
  name: string;
  local_date: string;
  duration_sec: number | null;
  exercises: { name: string; tracking_type: TrackingType; sets: SharedSet[] }[];
}

export interface SharedExercise {
  id: string;
  name: string;
  primary_muscle: string;
  secondary_muscles: SecondaryMuscle[];
  tracking_type: TrackingType;
  weight_step: number;
  bar_weight: number | null;
  default_rest_sec: number;
  bodyweight_pct: number;
}

export interface SharedRoutine {
  id: string;
  name: string;
  exercises: {
    exercise: SharedExercise;
    target_sets: number;
    rep_min: number | null;
    rep_max: number | null;
    target_rir: number | null;
    rest_sec: number | null;
    superset_group: number | null;
  }[];
}

export interface FriendProfile {
  username: string;
  name: string;
  color: AvatarColor;
  created_at: number;
  workouts: number;
  /** Semanas seguidas con al menos un entreno terminado */
  streak: number;
  /** Últimos 30 días, sin contar el peso corporal */
  tonnage_kg: number;
  records: SharedRecord[];
  recent: SharedWorkout[];
  routines: SharedRoutine[];
}
