import { env, exports } from 'cloudflare:workers';
import schema from '../db/schema.sql?raw';
import { derivePassword } from '../shared/account';

export const KEY = 'clave-de-prueba';

/** Parte un fichero .sql en sentencias. */
export const statements = (sql: string) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);

/** Hijos antes que padres para respetar las claves foráneas */
const DROP_ORDER = ['sets', 'workout_exercises', 'workouts', 'routine_exercises', 'routines', 'exercise_secondary_muscles',
  'exercises', 'muscle_targets', 'muscle_groups', 'settings', 'profile_cache', 'sessions', 'invites', 'login_attempts', 'users'];

export async function dropAll() {
  const { results } = await env.DB.prepare(
    "SELECT type, name FROM sqlite_schema WHERE type IN ('view','table') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  ).all<{ type: string; name: string }>();
  results.sort((a, b) => (a.type === b.type ? DROP_ORDER.indexOf(a.name) - DROP_ORDER.indexOf(b.name) : a.type === 'view' ? -1 : 1));
  if (results.length) await env.DB.batch(results.map((r) => env.DB.prepare(`DROP ${r.type} ${r.name}`)));
}

/** Deja la base recién creada, con solo los datos iniciales del esquema. */
export async function resetDb() {
  await dropAll();
  await env.DB.batch(statements(schema).map((sql) => env.DB.prepare(sql)));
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

// ---------- Cuentas ----------

/** Como api(), pero con cabeceras propias y devolviendo la cookie de sesión. */
export async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await exports.default.fetch(new Request(`https://gym.test${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  const text = await res.text();
  const setCookie = res.headers.get('Set-Cookie');
  return { status: res.status, headers: res.headers, data: (text ? JSON.parse(text) : null) as T, setCookie, cookie: setCookie?.split(';')[0] ?? '' };
}

/** Contraseña tal como la manda el móvil. Con pocas vueltas para que las pruebas vayan rápidas. */
export const derived = (username: string, password: string) => derivePassword(username, password, 10);

export interface TestUser {
  id: string;
  username: string;
  cookie: string;
  recovery: string;
  api: <T = any>(method: string, path: string, body?: unknown) => Promise<{ status: number; data: T; setCookie: string | null }>;
}

const asUser = (r: Awaited<ReturnType<typeof call<any>>>): TestUser => ({
  id: r.data.user.id, username: r.data.user.username, cookie: r.cookie, recovery: r.data.recovery_code,
  api: (method, path, body) => call(method, path, body, { Cookie: r.cookie }),
});

/** El administrador crea su cuenta con la API_KEY. */
export async function claimAdmin(username = 'alejandro', password = 'contraseña larga'): Promise<TestUser> {
  const r = await call('POST', '/api/auth/claim', { username, name: 'Alejandro', password: await derived(username, password) }, { 'X-API-KEY': KEY });
  if (r.status !== 201) throw new Error(JSON.stringify(r.data));
  return asUser(r);
}

export async function signUp(admin: TestUser, username: string, password = 'contraseña larga'): Promise<TestUser> {
  const invite = await admin.api('POST', '/api/invites', { kind: 'signup' });
  const r = await call('POST', '/api/auth/register', { code: invite.data.code, username, name: username, password: await derived(username, password) });
  if (r.status !== 201) throw new Error(JSON.stringify(r.data));
  return asUser(r);
}
