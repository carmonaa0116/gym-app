import { normalizeUsername, type Account } from '../../shared/account';
import type { FriendProfile, Member, SharedRoutine, SharedWorkout } from '../../shared/group';
import { shiftDay, weekStreak } from '../../shared/metrics';
import { json, notFound, type Env } from '../lib/http';
import type { Row } from '../lib/tables';
import { localToday, weekStartOf } from './analytics';

const RECENT = 10;
const NOT_FOUND = 'Ese perfil no existe o es privado';

/**
 * /api/group — los miembros y lo que cada uno enseña a los demás. Solo lectura.
 *
 * Es el único sitio donde se leen datos de otra persona. Lo que sale está escrito columna a
 * columna: nunca peso corporal, ni cargas que lo incluyan, ni notas (test/group.test.ts).
 */
export async function group(request: Request, env: Env, user: Account, username: string | undefined): Promise<Response> {
  if (request.method !== 'GET') throw notFound('Ruta desconocida');
  return json(username ? await friendProfile(env, user, normalizeUsername(decodeURIComponent(username))) : await members(env, user));
}

async function members(env: Env, user: Account): Promise<Member[]> {
  const { results } = await env.DB.prepare(
    `SELECT CASE WHEN is_private = 1 AND id <> ?1 THEN NULL ELSE username END AS username, name, color, id = ?1 AS me
       FROM users WHERE password_hash IS NOT NULL ORDER BY name COLLATE NOCASE, username`,
  ).bind(user.id).all<Omit<Member, 'me'> & { me: number }>();
  return results.map((m) => ({ ...m, me: m.me === 1 }));
}

type Computed = Omit<FriendProfile, 'username' | 'name' | 'color' | 'created_at'>;

async function friendProfile(env: Env, viewer: Account, username: string): Promise<FriendProfile> {
  // Privado e inexistente dan la misma respuesta
  const owner = await env.DB.prepare(
    'SELECT id, username, name, color, created_at FROM users WHERE username = ?1 AND password_hash IS NOT NULL AND (is_private = 0 OR id = ?2)',
  ).bind(username, viewer.id).first<Row>();
  if (!owner) throw notFound(NOT_FOUND);

  const { id, ...shown } = owner;
  return { ...(shown as Pick<FriendProfile, 'username' | 'name' | 'color' | 'created_at'>), ...(await cached(env, id, localToday(env))) };
}

/** Recorrer todo el historial gasta filas del límite diario: solo se repite si hay algo nuevo o cambia el día. */
async function cached(env: Env, ownerId: string, today: string): Promise<Computed> {
  const tables = ['workouts', 'workout_exercises', 'sets', 'exercises', 'routines', 'routine_exercises', 'settings'];
  const now = await env.DB.prepare(
    `SELECT ${tables.map((t) => `COALESCE((SELECT MAX(synced_at) FROM ${t} WHERE user_id = ?1), 0)`).join(" || '-' || ")} AS stamp,
            (SELECT stamp FROM profile_cache WHERE user_id = ?1) AS cached_stamp,
            (SELECT data FROM profile_cache WHERE user_id = ?1) AS data`,
  ).bind(ownerId).first<{ stamp: string; cached_stamp: string | null; data: string | null }>();
  const stamp = `${today}|${now!.stamp}`;
  if (now!.cached_stamp === stamp) return JSON.parse(now!.data!);

  const data = await compute(env, ownerId, today);
  await env.DB.prepare(
    'INSERT INTO profile_cache (user_id, stamp, data) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET stamp = excluded.stamp, data = excluded.data',
  ).bind(ownerId, stamp, JSON.stringify(data)).run();
  return data;
}

async function compute(env: Env, ownerId: string, today: string): Promise<Computed> {
  const weekStart = await weekStartOf(env, ownerId);
  const [days, tonnage, records, sets, routines] = await env.DB.batch<Row>([
    env.DB.prepare('SELECT local_date AS day FROM workouts WHERE user_id = ?1 AND deleted_at IS NULL AND ended_at IS NOT NULL').bind(ownerId),
    // weight_kg es lo que se carga: con peso corporal, solo el lastre
    env.DB.prepare(
      `SELECT ROUND(COALESCE(SUM(MAX(0, COALESCE(m.weight_kg, 0)) * COALESCE(m.reps, 0)), 0), 1) AS kg
         FROM (SELECT id FROM workouts WHERE user_id = ?1 AND deleted_at IS NULL AND local_date BETWEEN ?2 AND ?3) p
        CROSS JOIN v_completed_sets m ON m.user_id = ?1 AND m.workout_id = p.id
        WHERE m.set_type <> 'warmup' AND m.tracking_type <> 'time'`,
    ).bind(ownerId, shiftDay(today, -29), today),
    env.DB.prepare(
      `WITH best AS (
         SELECT m.exercise_id, m.weight_kg, m.reps, MAX(m.e1rm_kg) OVER (PARTITION BY m.exercise_id) AS e1rm,
                ROW_NUMBER() OVER (PARTITION BY m.exercise_id ORDER BY COALESCE(m.weight_kg, 0) DESC, m.reps DESC) AS place
           FROM v_set_metrics m WHERE m.user_id = ?1 AND m.is_effective = 1 AND m.reps > 0)
       SELECT e.name AS exercise, e.tracking_type, b.weight_kg, b.reps,
              CASE WHEN e.bodyweight_pct = 0 THEN ROUND(b.e1rm, 1) END AS e1rm_kg
         FROM best b JOIN exercises e ON e.user_id = ?1 AND e.id = b.exercise_id
        WHERE b.place = 1 AND e.deleted_at IS NULL AND e.tracking_type <> 'time'
          AND (b.weight_kg > 0 OR e.tracking_type = 'bodyweight_reps')
        ORDER BY e.name COLLATE NOCASE`,
    ).bind(ownerId),
    env.DB.prepare(
      `WITH page AS (
         SELECT id, name, local_date, started_at, (ended_at - started_at) / 1000 AS duration_sec
           FROM workouts WHERE user_id = ?1 AND deleted_at IS NULL AND ended_at IS NOT NULL
          ORDER BY local_date DESC, started_at DESC LIMIT ${RECENT})
       SELECT p.id, p.name, p.local_date, p.duration_sec, m.workout_exercise_id, e.name AS exercise, e.tracking_type,
              m.set_type, m.weight_kg, m.reps, m.duration_sec AS set_duration
         FROM page p
         LEFT JOIN v_completed_sets m ON m.user_id = ?1 AND m.workout_id = p.id
         LEFT JOIN workout_exercises we ON we.user_id = ?1 AND we.id = m.workout_exercise_id
         LEFT JOIN exercises e ON e.user_id = ?1 AND e.id = m.exercise_id
        ORDER BY p.local_date DESC, p.started_at DESC, we.position, m.position`,
    ).bind(ownerId),
    env.DB.prepare(
      `SELECT r.id AS routine_id, r.name AS routine, l.target_sets, l.rep_min, l.rep_max, l.target_rir, l.rest_sec, l.superset_group,
              e.id, e.name, e.primary_muscle, e.tracking_type, e.weight_step, e.bar_weight, e.default_rest_sec, e.bodyweight_pct,
              (SELECT json_group_array(json_object('muscle_id', s.muscle_id, 'factor', s.factor))
                 FROM exercise_secondary_muscles s WHERE s.user_id = ?1 AND s.exercise_id = e.id) AS secondary_muscles
         FROM routines r
         JOIN routine_exercises l ON l.user_id = ?1 AND l.routine_id = r.id AND l.deleted_at IS NULL
         JOIN exercises e ON e.user_id = ?1 AND e.id = l.exercise_id
        WHERE r.user_id = ?1 AND r.deleted_at IS NULL AND r.archived_at IS NULL
        ORDER BY r.sort_order, r.created_at, r.id, l.position`,
    ).bind(ownerId),
  ]);

  const finished = days!.results.map((d) => d.day as string);
  return {
    workouts: finished.length,
    streak: weekStreak(finished, today, weekStart),
    tonnage_kg: tonnage!.results[0]!.kg,
    records: records!.results as unknown as Computed['records'],
    recent: toWorkouts(sets!.results),
    routines: toRoutines(routines!.results),
  };
}

function toWorkouts(rows: Row[]): SharedWorkout[] {
  return [...Map.groupBy(rows, (r) => r.id).values()].map((list) => ({
    name: list[0]!.name,
    local_date: list[0]!.local_date,
    duration_sec: list[0]!.duration_sec,
    exercises: [...Map.groupBy(list.filter((r) => r.workout_exercise_id), (r) => r.workout_exercise_id).values()].map((sets) => ({
      name: sets[0]!.exercise,
      tracking_type: sets[0]!.tracking_type,
      sets: sets.map((s) => ({ set_type: s.set_type, weight_kg: s.weight_kg, reps: s.reps, duration_sec: s.set_duration })),
    })),
  }));
}

function toRoutines(rows: Row[]): SharedRoutine[] {
  return [...Map.groupBy(rows, (r) => r.routine_id).values()].map((list) => ({
    id: list[0]!.routine_id,
    name: list[0]!.routine,
    exercises: list.map(({ routine_id: _r, routine: _n, target_sets, rep_min, rep_max, target_rir, rest_sec, superset_group, ...e }) => ({
      exercise: { ...e, secondary_muscles: JSON.parse(e.secondary_muscles) } as SharedRoutine['exercises'][number]['exercise'],
      target_sets, rep_min, rep_max, target_rir, rest_sec, superset_group,
    })),
  }));
}
