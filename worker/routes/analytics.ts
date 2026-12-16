import type { ExerciseProgress, MuscleGroup, Overview, Range, VolumeStatus } from '../../shared/types';
import { parseWeekStart, weekOf, type WeekStart } from '../../shared/metrics';
import { badRequest, json, notFound, type Env } from '../lib/http';

const DAY = 86_400_000;
const RANGE_DAYS: Record<Range, number> = { '7d': 7, '30d': 30, '90d': 90, all: Infinity };
const round1 = (n: number) => Math.round(n * 10) / 10;

/** GET /api/analytics/overview?range=7d|30d|90d|all&today=YYYY-MM-DD */
export async function overview(env: Env, userId: string, url: URL): Promise<Response> {
  const { range, from, to } = parsePeriod(env, url);
  const weekStart = await weekStartOf(env, userId);

  const [data, muscles, first] = await env.DB.batch<any>([
    // Se agrupa una vez por entreno y ejercicio, y de ahí salen las tres vistas
    env.DB.prepare(
      `WITH base AS MATERIALIZED (
         SELECT m.workout_id, m.exercise_id, m.local_date,
                date(m.local_date, '-6 days', ?5) AS week,
                SUM(m.is_effective) AS sets, SUM(m.tonnage_kg) AS kg
           -- CROSS JOIN: primero los entrenos del periodo, y solo sus series
           FROM (SELECT id FROM workouts WHERE user_id = ?4 AND deleted_at IS NULL AND local_date BETWEEN ?1 AND ?3) p
          CROSS JOIN v_set_metrics m ON m.user_id = ?4 AND m.workout_id = p.id
          GROUP BY m.workout_id, m.exercise_id
       ), by_muscle AS MATERIALIZED (
         SELECT b.week, b.local_date >= ?2 AS in_range, x.muscle_id,
                SUM(b.sets * x.factor) AS sets, SUM(b.kg * x.is_primary) AS kg
           FROM base b JOIN v_exercise_muscles x ON x.user_id = ?4 AND x.exercise_id = b.exercise_id
          GROUP BY 1, 2, 3
       )
       SELECT
         (SELECT json_group_array(json_object('week', week, 'muscle_id', muscle_id, 'sets', sets, 'tonnage_kg', kg))
            FROM (SELECT week, muscle_id, ROUND(SUM(sets), 1) AS sets, ROUND(SUM(kg), 1) AS kg
                    FROM by_muscle GROUP BY week, muscle_id HAVING SUM(sets) > 0 OR SUM(kg) > 0
                   ORDER BY week, muscle_id)) AS weekly,
         (SELECT json_group_object(muscle_id, json_array(sets, kg))
            FROM (SELECT muscle_id, SUM(sets) AS sets, SUM(kg) AS kg FROM by_muscle WHERE in_range GROUP BY muscle_id)) AS totals,
         (SELECT json_group_array(json_object('workout_id', id, 'name', name, 'local_date', local_date,
                                              'duration_sec', duration, 'sets', sets, 'tonnage_kg', kg))
            FROM (SELECT w.id, w.name, w.local_date, (w.ended_at - w.started_at) / 1000 AS duration,
                         SUM(b.sets) AS sets, ROUND(SUM(b.kg), 1) AS kg
                    FROM base b CROSS JOIN workouts w ON w.user_id = ?4 AND w.id = b.workout_id
                   WHERE b.local_date >= ?2
                   GROUP BY w.id ORDER BY w.local_date, w.started_at)) AS sessions`,
    ).bind(weekOf(from, weekStart), from, to, userId, weekStart === 'sunday' ? 'weekday 0' : 'weekday 1'),
    env.DB.prepare('SELECT * FROM v_muscle_groups WHERE user_id = ? ORDER BY sort_order').bind(userId),
    env.DB.prepare('SELECT local_date AS day FROM workouts WHERE user_id = ? AND deleted_at IS NULL ORDER BY local_date LIMIT 1').bind(userId),
  ]);

  const row = data!.results[0];
  const totals: Record<string, [number, number]> = JSON.parse(row.totals);
  const totalSets = Object.values(totals).reduce((sum, [sets]) => sum + sets, 0);

  // La media semanal cuenta desde el primer entreno, para no diluirla si empezaste hace poco
  const firstDay: string = first!.results[0]?.day ?? to;
  const start = firstDay > from ? firstDay : from;
  const weeks = Math.max(7, (Date.parse(to) - Date.parse(start)) / DAY + 1) / 7;

  const result: Overview = {
    range,
    from: range === 'all' ? (first!.results[0]?.day ?? null) : from,
    to,
    weekly: JSON.parse(row.weekly),
    muscles: (muscles!.results as MuscleGroup[]).map((m) => {
      const [sets, kg] = totals[m.id] ?? [0, 0];
      const weeklyAvg = round1(sets / weeks);
      return {
        muscle_id: m.id,
        name: m.name,
        sets: round1(sets),
        tonnage_kg: round1(kg),
        share_pct: totalSets ? round1((sets / totalSets) * 100) : 0,
        weekly_avg: weeklyAvg,
        status: volumeStatus(weeklyAvg, m),
      };
    }),
    sessions: JSON.parse(row.sessions),
  };
  return json(result);
}

/** GET /api/analytics/exercises/:id — evolución del peso máximo y del 1RM estimado */
export async function exerciseProgress(env: Env, userId: string, url: URL, id: string): Promise<Response> {
  const { from, to } = parsePeriod(env, url);

  const [exercise, sessions] = await env.DB.batch<any>([
    env.DB.prepare('SELECT name FROM exercises WHERE user_id = ? AND id = ?').bind(userId, id),
    env.DB.prepare(
      `SELECT workout_id, local_date,
              ROUND(MAX(CASE WHEN is_effective THEN load_kg END), 2) AS top_weight_kg,
              ROUND(MAX(e1rm_kg), 1) AS e1rm_kg,
              ROUND(SUM(tonnage_kg), 1) AS tonnage_kg,
              SUM(is_effective) AS sets
         FROM v_set_metrics
        WHERE user_id = ?4 AND exercise_id = ?1 AND local_date BETWEEN ?2 AND ?3
        GROUP BY workout_id
       HAVING SUM(is_effective) > 0
        ORDER BY local_date, started_at`,
    ).bind(id, from, to, userId),
  ]);
  if (!exercise!.results.length) throw notFound('Ese ejercicio no existe');

  const points = sessions!.results as ExerciseProgress['points'];
  const best = (key: 'top_weight_kg' | 'e1rm_kg') =>
    points.reduce<number | null>((max, p) => (p[key] !== null && (max === null || p[key] > max) ? p[key] : max), null);

  const result: ExerciseProgress = {
    exercise_id: id,
    name: exercise!.results[0].name,
    points,
    best: { top_weight_kg: best('top_weight_kg'), e1rm_kg: best('e1rm_kg') },
  };
  return json(result);
}

/** Ajuste "Inicio de semana" del usuario */
export async function weekStartOf(env: Env, userId: string): Promise<WeekStart> {
  const value = await env.DB.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'week_start'").bind(userId).first<string>('value');
  return parseWeekStart(value && JSON.parse(value));
}

function volumeStatus(weeklySets: number, m: MuscleGroup): VolumeStatus {
  if (weeklySets < m.sets_maintenance) return 'insufficient';
  if (weeklySets < m.sets_optimal_min) return 'maintenance';
  return weeklySets <= m.sets_optimal_max ? 'optimal' : 'excessive';
}

// ---------- Fechas (siempre días locales 'YYYY-MM-DD') ----------

function parsePeriod(env: Env, url: URL): { range: Range; from: string; to: string } {
  const range = (url.searchParams.get('range') ?? '30d') as Range;
  if (!Object.hasOwn(RANGE_DAYS, range)) throw badRequest('range debe ser 7d, 30d, 90d o all');

  const to = url.searchParams.get('today') ?? localToday(env);
  if (!isDay(to)) throw badRequest('today debe ser una fecha YYYY-MM-DD');
  return { range, from: range === 'all' ? '0001-01-01' : shiftDay(to, 1 - RANGE_DAYS[range]), to };
}

/** Día actual en la zona horaria configurada. 'sv-SE' ya da el formato YYYY-MM-DD. */
export const localToday = (env: Env) => new Intl.DateTimeFormat('sv-SE', { timeZone: env.TIMEZONE || 'Europe/Madrid' }).format(new Date());

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shiftDay = (day: string, days: number) => toDay(Date.parse(day) + days * DAY);

function isDay(value: string): boolean {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  return !Number.isNaN(ms) && toDay(ms) === value;
}
