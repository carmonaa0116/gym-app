import { env, exports } from 'cloudflare:workers';
import schema from '../db/schema.sql?raw';

export const KEY = 'clave-de-prueba';

/** Deja la base recién creada, con solo los datos iniciales del esquema. */
export async function resetDb() {
  const { results } = await env.DB.prepare(
    "SELECT type, name FROM sqlite_schema WHERE type IN ('view','table') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  ).all<{ type: string; name: string }>();
  // Hijos antes que padres para respetar las claves foráneas
  const order = ['sets', 'workout_exercises', 'workouts', 'routine_exercises', 'routines',
    'exercise_secondary_muscles', 'exercises', 'muscle_groups', 'settings'];
  results.sort((a, b) => (a.type === b.type ? order.indexOf(a.name) - order.indexOf(b.name) : a.type === 'view' ? -1 : 1));
  const drops = results.map((r) => `DROP ${r.type} ${r.name}`);
  const creates = schema.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  await env.DB.batch([...drops, ...creates].map((sql) => env.DB.prepare(sql)));
}

export async function api<T = any>(method: string, path: string, body?: unknown, key: string | null = KEY) {
  const headers: Record<string, string> = {};
  if (key !== null) headers['X-API-KEY'] = key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await exports.default.fetch(
    new Request(`https://gym.test${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
  const text = await res.text();
  let data: T;
  try { data = JSON.parse(text); } catch { data = text as T; }
  return { status: res.status, headers: res.headers, data };
}

export const at = (day: string, hour = 18) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);

export const exercise = (id: string, primary_muscle: string, extra = {}) => ({
  id, name: id, primary_muscle, tracking_type: 'weight_reps', created_at: 1, updated_at: 1, ...extra,
});

/** Filas planas de un entreno, como las envía el móvil. sets: [tipo, kg, reps] */
export function session(
  id: string, day: string,
  list: [exercise: string, sets: [type: string, kg: number | null, reps: number][]][],
  extra = {},
) {
  const t = at(day);
  return {
    workouts: [{ id, name: 'Push', local_date: day, started_at: t, ended_at: t + 3_600_000, updated_at: t, ...extra }],
    workout_exercises: list.map(([exercise_id], i) => ({
      id: `${id}-${i}`, workout_id: id, exercise_id, position: i, updated_at: t,
    })),
    sets: list.flatMap(([, sets], i) =>
      sets.map(([set_type, weight_kg, reps], j) => ({
        id: `${id}-${i}-${j}`, workout_exercise_id: `${id}-${i}`, position: j,
        set_type, weight_kg, reps, completed_at: t, updated_at: t,
      })),
    ),
  };
}

export async function push(changes: Record<string, unknown[]>) {
  const r = await api('POST', '/api/sync', { cursor: {}, changes });
  if (r.status !== 200) throw new Error(JSON.stringify(r.data));
  return r.data;
}
