import type { Changes, TableName } from '../../shared/types';
import { badRequest, isObject, json, notFound, readJson, type Env } from '../lib/http';
import { decodeRow, selectOwn, TABLES, upsertStatements, type Row } from '../lib/tables';

/**
 * CRUD de rutinas, ejercicios y entrenos como documentos anidados.
 * El móvil trabaja con /api/sync; esto sirve para usar la API desde un PC o un script.
 */
interface Resource {
  table: TableName;
  /** Lista anidada: cómo se llama en el documento y qué columna apunta al padre */
  children?: { field: string; foreignKey: string; resource: Resource };
}

const EXERCISES: Resource = { table: 'exercises' };
const ROUTINES: Resource = {
  table: 'routines',
  children: { field: 'exercises', foreignKey: 'routine_id', resource: { table: 'routine_exercises' } },
};
const WORKOUTS: Resource = {
  table: 'workouts',
  children: {
    field: 'exercises',
    foreignKey: 'workout_id',
    resource: {
      table: 'workout_exercises',
      children: { field: 'sets', foreignKey: 'workout_exercise_id', resource: { table: 'sets' } },
    },
  },
};
const MUSCLE_GROUPS: Resource = { table: 'muscle_groups' };

const RESOURCES: Record<string, Resource> = {
  exercises: EXERCISES,
  routines: ROUTINES,
  workouts: WORKOUTS,
  'muscle-groups': MUSCLE_GROUPS,
};

/** Campos que gestiona el servidor: no se cambian con PATCH */
const READ_ONLY = new Set(['id', 'created_at', 'updated_at', 'synced_at', 'deleted_at']);

export async function crud(request: Request, env: Env, userId: string, url: URL, segments: string[]): Promise<Response> {
  const [name = '', id, action] = segments;
  const resource = Object.hasOwn(RESOURCES, name) ? RESOURCES[name] : undefined;
  if (!resource || segments.length > 3) throw notFound('Ruta desconocida');
  const route = `${request.method} ${id ? ':id' : ''}${action ? `/${action}` : ''}`.trim();
  const editable = resource !== MUSCLE_GROUPS;

  if (route === 'GET') return json(resource === WORKOUTS ? await listWorkouts(env, userId, url) : await list(env, userId, resource, url));
  if (route === 'POST' && editable) return json(await save(env, userId, resource, crypto.randomUUID(), await readJson(request)), 201);

  if (id) {
    if (route === 'GET :id') return json(await load(env, userId, resource, id));
    if (route === 'PATCH :id') return json(await patch(env, userId, resource, id, await readJson(request)));
    if (route === 'PUT :id' && editable) return json(await save(env, userId, resource, id, await readJson(request)));
    if (route === 'DELETE :id' && editable) return remove(env, userId, resource, id);
    if (route === 'POST :id/duplicate' && resource === ROUTINES) return json(await duplicateRoutine(env, userId, id), 201);
    if (route === 'GET :id/last' && resource === EXERCISES) return json(await lastSession(env, userId, id, url.searchParams.get('exclude')));
  }
  throw notFound('Ruta desconocida');
}

// ---------- Lectura ----------

const alive = (table: TableName) => ('deleted_at' in TABLES[table].columns ? `${table}.deleted_at IS NULL` : 'true');

async function list(env: Env, userId: string, resource: Resource, url: URL): Promise<Row[]> {
  const { table } = resource;
  const conditions = [alive(table)];
  if ('archived_at' in TABLES[table].columns) {
    conditions.push(url.searchParams.get('archived') === '1' ? 'archived_at IS NOT NULL' : 'archived_at IS NULL');
  }
  const order = 'sort_order' in TABLES[table].columns ? 'sort_order, name COLLATE NOCASE' : 'name COLLATE NOCASE';
  const { results } = await env.DB.prepare(`${selectOwn(table)} AND ${conditions.join(' AND ')} ORDER BY ${order}`).bind(userId).all<Row>();
  return attachChildren(env, userId, resource, results.map(decodeRow));
}

async function load(env: Env, userId: string, resource: Resource, id: string): Promise<Row> {
  const { table } = resource;
  const row = await env.DB.prepare(`${selectOwn(table)} AND id = ?2 AND ${alive(table)}`).bind(userId, id).first<Row>();
  if (!row) throw notFound();
  return (await attachChildren(env, userId, resource, [decodeRow(row)]))[0]!;
}

/** Cuelga las listas anidadas de cada fila. Una consulta por nivel, no por fila. */
async function attachChildren(env: Env, userId: string, resource: Resource, rows: Row[], includeDeleted = false): Promise<Row[]> {
  if (!resource.children) return rows;
  const { field, foreignKey, resource: child } = resource.children;
  const { results } = await env.DB.prepare(
    `${selectOwn(child.table)} AND ${foreignKey} IN (SELECT value FROM json_each(?2))
       ${includeDeleted ? '' : `AND ${alive(child.table)}`} ORDER BY position, id`,
  ).bind(userId, JSON.stringify(rows.map((r) => r.id))).all<Row>();

  const children = Map.groupBy(await attachChildren(env, userId, child, results, includeDeleted), (c) => c[foreignKey]);
  return rows.map((row) => ({ ...row, [field]: children.get(row.id) ?? [] }));
}

/** Historial paginado: del más reciente al más antiguo, con resumen de cada entreno. */
async function listWorkouts(env: Env, userId: string, url: URL) {
  const limit = Math.trunc(Number(url.searchParams.get('limit') ?? 20));
  if (!(limit >= 1 && limit <= 100)) throw badRequest('limit debe estar entre 1 y 100');
  const before = url.searchParams.get('before');
  const position = before === null ? ['9999-12-31', Number.MAX_SAFE_INTEGER] : before.split('_').map((v, i) => (i ? Number(v) : v));
  if (position.length !== 2 || !Number.isSafeInteger(position[1])) throw badRequest('before no es válido');

  const { results } = await env.DB.prepare(
    `WITH page AS (
       SELECT id, routine_id, name, local_date, started_at, ended_at, bodyweight_kg, notes
         FROM workouts
        WHERE user_id = ?1 AND deleted_at IS NULL AND (local_date, started_at) < (?2, ?3)
        ORDER BY local_date DESC, started_at DESC LIMIT ?4)
     SELECT page.*,
            (SELECT json_array(COUNT(DISTINCT workout_exercise_id), COALESCE(SUM(is_effective), 0),
                               ROUND(COALESCE(SUM(tonnage_kg), 0), 1))
               FROM v_set_metrics WHERE user_id = ?1 AND workout_id = page.id) AS summary
       FROM page ORDER BY local_date DESC, started_at DESC`,
  ).bind(userId, ...position, limit + 1).all<Row>();

  const items: Row[] = results.slice(0, limit).map(({ summary, ...workout }) => {
    const [exercise_count, set_count, tonnage_kg] = JSON.parse(summary);
    return { ...workout, exercise_count, set_count, tonnage_kg };
  });
  const last = items.at(-1);
  return { items, next: results.length > limit && last ? `${last.local_date}_${last.started_at}` : null };
}

/** "Última vez": series completadas de la sesión más reciente con ese ejercicio. */
async function lastSession(env: Env, userId: string, exerciseId: string, excludeWorkout: string | null) {
  const { results } = await env.DB.prepare(
    `WITH last AS (
       SELECT we.id, w.id AS workout_id, w.local_date
         FROM workout_exercises we JOIN workouts w ON w.user_id = we.user_id AND w.id = we.workout_id
        WHERE we.user_id = ?1 AND we.exercise_id = ?2 AND w.id <> ?3 AND we.deleted_at IS NULL AND w.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM sets s WHERE s.user_id = ?1 AND s.workout_exercise_id = we.id AND s.completed_at IS NOT NULL AND s.deleted_at IS NULL)
        ORDER BY w.started_at DESC LIMIT 1)
     SELECT last.workout_id, last.local_date, s.set_type, s.weight_kg, s.reps, s.duration_sec, s.rir
       FROM last JOIN sets s ON s.user_id = ?1 AND s.workout_exercise_id = last.id
      WHERE s.completed_at IS NOT NULL AND s.deleted_at IS NULL
      ORDER BY s.position`,
  ).bind(userId, exerciseId, excludeWorkout ?? '').all<Row>();

  if (!results.length) return null;
  const { workout_id, local_date } = results[0]!;
  return { workout_id, local_date, sets: results.map(({ workout_id: _w, local_date: _d, ...set }) => set) };
}

// ---------- Escritura ----------

/** Crea o reemplaza un documento entero. Los hijos que ya no vienen se marcan como borrados. */
async function save(env: Env, userId: string, resource: Resource, id: string, doc: Row): Promise<Row> {
  const stored = await env.DB.prepare(`${selectOwn(resource.table)} AND id = ?2`).bind(userId, id).first<Row>();
  const existing = stored ? (await attachChildren(env, userId, resource, [stored], true))[0] : undefined;

  const changes: Record<string, Row[]> = {};
  // Más nuevo que todo lo guardado, aunque el reloj del móvil fuese adelantado
  collect(resource, { ...doc, id }, existing, Math.max(Date.now(), newest(resource, existing) + 1), changes);
  await env.DB.batch(upsertStatements(env.DB, userId, changes as Changes));
  return load(env, userId, resource, id);
}

function collect(resource: Resource, doc: Row, existing: Row | undefined, now: number, changes: Record<string, Row[]>) {
  const { [resource.children?.field ?? '']: nested = [], ...row } = doc;
  (changes[resource.table] ??= []).push({ ...row, updated_at: now, deleted_at: null });
  if (!resource.children) return;

  const { field, foreignKey, resource: child } = resource.children;
  if (!Array.isArray(nested) || !nested.every(isObject)) throw badRequest(`${field} debe ser una lista de objetos`);
  const previous = new Map<unknown, Row>((existing?.[field] ?? []).map((c: Row) => [c.id, c]));

  nested.forEach((item: Row, position) => {
    const childId = typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID();
    collect(child, { ...item, id: childId, [foreignKey]: doc.id, position }, previous.get(childId), now, changes);
    previous.delete(childId);
  });
  for (const removed of previous.values()) {
    if (removed.deleted_at === null) (changes[child.table] ??= []).push({ ...removed, updated_at: now, deleted_at: now });
  }
}

function newest(resource: Resource, row: Row | undefined): number {
  if (!row) return 0;
  const nested: Row[] = resource.children ? row[resource.children.field] : [];
  return Math.max(row.updated_at, ...nested.map((c) => newest(resource.children!.resource, c)));
}

/** Cambia campos sueltos: renombrar, archivar, umbrales... */
async function patch(env: Env, userId: string, { table }: Resource, id: string, fields: Row): Promise<Row> {
  for (const field of Object.keys(fields)) {
    const known = field in TABLES[table].columns || (table === 'exercises' && field === 'secondary_muscles');
    if (!known || READ_ONLY.has(field)) throw badRequest(`Campo no editable: ${field}`);
  }
  const row = await load(env, userId, { table }, id);
  await write(env, userId, table, { ...row, ...fields }, row.updated_at);
  return load(env, userId, { table }, id);
}

async function remove(env: Env, userId: string, { table }: Resource, id: string): Promise<Response> {
  const row = await load(env, userId, { table }, id);
  await write(env, userId, table, { ...row, deleted_at: Date.now() }, row.updated_at);
  return new Response(null, { status: 204 });
}

async function write(env: Env, userId: string, table: TableName, row: Row, previous: number) {
  const updated_at = Math.max(Date.now(), previous + 1);
  await env.DB.batch(upsertStatements(env.DB, userId, { [table]: [{ ...row, updated_at }] } as Changes));
}

async function duplicateRoutine(env: Env, userId: string, id: string): Promise<Row> {
  const source = await load(env, userId, ROUTINES, id);
  return save(env, userId, ROUTINES, crypto.randomUUID(), {
    name: `${source.name} (copia)`,
    notes: source.notes,
    sort_order: source.sort_order,
    exercises: source.exercises.map(({ id: _id, ...rest }: Row) => rest),
  });
}
