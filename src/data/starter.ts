import type { Exercise } from '../../shared/types';

type Starter = Pick<Exercise, 'name' | 'primary_muscle' | 'secondary_muscles'> & Partial<Pick<Exercise, 'tracking_type' | 'weight_step' | 'bar_weight' | 'default_rest_sec' | 'bodyweight_pct'>>;

const s = (muscle_id: string, factor = 0.5) => ({ muscle_id, factor });

/** Ejercicios básicos. Se cargan solo si se pulsa el botón; el usuario los edita o borra como quiera. */
export const STARTER_EXERCISES: Starter[] = [
  { name: 'Press banca', primary_muscle: 'chest', secondary_muscles: [s('triceps'), s('shoulders')], bar_weight: 20, default_rest_sec: 150 },
  { name: 'Press banca inclinado con mancuernas', primary_muscle: 'chest', secondary_muscles: [s('shoulders'), s('triceps')], weight_step: 2, default_rest_sec: 120 },
  { name: 'Aperturas en polea', primary_muscle: 'chest', secondary_muscles: [], weight_step: 2.5, default_rest_sec: 75 },
  { name: 'Fondos en paralelas', primary_muscle: 'chest', secondary_muscles: [s('triceps'), s('shoulders')], tracking_type: 'bodyweight_reps', bodyweight_pct: 1, default_rest_sec: 120 },
  { name: 'Dominadas', primary_muscle: 'back', secondary_muscles: [s('biceps')], tracking_type: 'bodyweight_reps', bodyweight_pct: 1, default_rest_sec: 150 },
  { name: 'Remo con barra', primary_muscle: 'back', secondary_muscles: [s('biceps')], bar_weight: 20, default_rest_sec: 120 },
  { name: 'Jalón al pecho', primary_muscle: 'back', secondary_muscles: [s('biceps')], default_rest_sec: 105 },
  { name: 'Remo en polea baja', primary_muscle: 'back', secondary_muscles: [s('biceps')], default_rest_sec: 90 },
  { name: 'Press militar', primary_muscle: 'shoulders', secondary_muscles: [s('triceps')], bar_weight: 20, default_rest_sec: 135 },
  { name: 'Elevaciones laterales', primary_muscle: 'shoulders', secondary_muscles: [], weight_step: 1, default_rest_sec: 60 },
  { name: 'Curl de bíceps con barra', primary_muscle: 'biceps', secondary_muscles: [], default_rest_sec: 75 },
  { name: 'Curl martillo', primary_muscle: 'biceps', secondary_muscles: [], weight_step: 2, default_rest_sec: 75 },
  { name: 'Extensión de tríceps en polea', primary_muscle: 'triceps', secondary_muscles: [], default_rest_sec: 75 },
  { name: 'Press francés', primary_muscle: 'triceps', secondary_muscles: [], bar_weight: 20, default_rest_sec: 90 },
  { name: 'Sentadilla', primary_muscle: 'quads', secondary_muscles: [s('glutes'), s('hamstrings', 0.25)], bar_weight: 20, default_rest_sec: 180 },
  { name: 'Prensa de piernas', primary_muscle: 'quads', secondary_muscles: [s('glutes')], weight_step: 5, default_rest_sec: 150 },
  { name: 'Extensión de cuádriceps', primary_muscle: 'quads', secondary_muscles: [], default_rest_sec: 75 },
  { name: 'Peso muerto rumano', primary_muscle: 'hamstrings', secondary_muscles: [s('glutes'), s('back', 0.25)], bar_weight: 20, default_rest_sec: 150 },
  { name: 'Curl femoral', primary_muscle: 'hamstrings', secondary_muscles: [], default_rest_sec: 75 },
  { name: 'Hip thrust', primary_muscle: 'glutes', secondary_muscles: [s('hamstrings', 0.25)], bar_weight: 20, weight_step: 5, default_rest_sec: 120 },
  { name: 'Elevación de gemelos de pie', primary_muscle: 'calves', secondary_muscles: [], weight_step: 5, default_rest_sec: 60 },
  { name: 'Crunch en polea', primary_muscle: 'core', secondary_muscles: [], default_rest_sec: 60 },
  { name: 'Plancha', primary_muscle: 'core', secondary_muscles: [], tracking_type: 'time', default_rest_sec: 60 },
];

/** Identificador estable por nombre: cargar dos veces, o en dos móviles, no duplica. */
export const starterId = (name: string) =>
  'base-' + name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
