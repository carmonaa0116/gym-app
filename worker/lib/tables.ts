import type { Changes, TableName } from '../../shared/types';
import { badRequest, isObject } from './http';

interface TableSpec {
  /** Clave dentro de cada usuario: la de la tabla es (user_id, pk) */
  pk: 'id' | 'key';
  /** De dónde se lee, si no es de la propia tabla */
  view?: string;
  /** Dónde se escribe y con qué columnas (móvil -> tabla), si no es en la propia tabla */
  store?: { table: string; columns: Record<string, string> };
  /** Columna -> valor por defecto si el móvil no la envía (null = sin valor por defecto) */
  columns: Record<string, string | number | null>;
}

/** Orden padres -> hijos: se escribe en este orden para cumplir las claves foráneas. */
export const TABLES: Record<TableName, TableSpec> = {
  muscle_groups: {
    pk: 'id',
    // El catálogo es común; lo único que cada uno cambia son sus umbrales
    view: 'v_muscle_groups',
    store: {
      table: 'muscle_targets',
      columns: {
        id: 'muscle_id', sets_maintenance: 'sets_maintenance', sets_optimal_min: 'sets_optimal_min',
        sets_optimal_max: 'sets_optimal_max', updated_at: 'updated_at',
      },
    },
    columns: { id: null, name: null, sort_order: 0, sets_maintenance: 6, sets_optimal_min: 10, sets_optimal_max: 20, updated_at: null },
  },
  exercises: {
    pk: 'id',
    columns: {
      id: null, name: null, primary_muscle: null, tracking_type: 'weight_reps', weight_step: 2.5, bar_weight: null,
      default_rest_sec: 120, bodyweight_pct: 0, notes: null, archived_at: null, created_at: null, updated_at: null, deleted_at: null,
    },
  },
  routines: {
    pk: 'id',
    columns: { id: null, name: null, notes: null, sort_order: 0, archived_at: null, created_at: null, updated_at: null, deleted_at: null },
  },
  routine_exercises: {
    pk: 'id',
    columns: {
      id: null, routine_id: null, exercise_id: null, position: null, superset_group: null, target_sets: 3, rep_min: null,
      rep_max: null, target_rir: null, rest_sec: null, notes: null, updated_at: null, deleted_at: null,
    },
  },
  workouts: {
    pk: 'id',
    columns: {
      id: null, routine_id: null, name: null, local_date: null, started_at: null, ended_at: null, bodyweight_kg: null,
      notes: null, updated_at: null, deleted_at: null,
    },
  },
  workout_exercises: {
    pk: 'id',
    columns: {
      id: null, workout_id: null, exercise_id: null, position: null, superset_group: null, rest_sec: null, notes: null,
      updated_at: null, deleted_at: null,
    },
  },
  sets: {
    pk: 'id',
    columns: {
      id: null, workout_exercise_id: null, position: null, set_type: 'working', weight_kg: null, reps: null,
      duration_sec: null, rir: null, completed_at: null, updated_at: null, deleted_at: null,
    },
  },
  settings: { pk: 'key', columns: { key: null, value: null, updated_at: null } },
};

export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

const SECONDARY_JSON = `(
  SELECT json_group_array(json_object('muscle_id', muscle_id, 'factor', factor))
    FROM (SELECT muscle_id, factor FROM exercise_secondary_muscles
          WHERE user_id = exercises.user_id AND exercise_id = exercises.id ORDER BY muscle_id))`;

const source = (table: TableName) => (TABLES[table].view ? `${TABLES[table].view} AS ${table}` : table);

/**
 * FROM de una tabla ya limitado al usuario, que va siempre en ?1. Es la única forma de leer
 * una tabla entera desde las rutas: lo demás se añade con AND.
 */
export const ownRows = (table: TableName) => `${source(table)} WHERE ${table}.user_id = ?1`;

/** SELECT de las filas del usuario (?1) con todas sus columnas. Pasar cada fila por decodeRow(). */
export function selectOwn(table: TableName): string {
  const columns = [...Object.keys(TABLES[table].columns), 'synced_at'].map((c) => `${table}.${c}`);
  if (table === 'exercises') columns.push(`${SECONDARY_JSON} AS secondary_muscles`);
  return `SELECT ${columns.join(', ')} FROM ${ownRows(table)}`;
}

/** Expresión SQL que convierte cada fila en un objeto JSON (para exportar). */
export function rowAsJson(table: TableName): string {
  const pairs = [...Object.keys(TABLES[table].columns), 'synced_at'].map((c) => `'${c}', ${table}.${c}`);
  if (table === 'exercises') pairs.push(`'secondary_muscles', json(${SECONDARY_JSON})`);
  return `json_object(${pairs.join(', ')})`;
}

export type Row = Record<string, any>;

export function decodeRow(row: Row): Row {
  if (typeof row.secondary_muscles === 'string') row.secondary_muscles = JSON.parse(row.secondary_muscles);
  return row;
}

/** Comprueba la forma del lote. Los valores concretos los valida el esquema SQL. */
export function parseChanges(value: unknown): Changes {
  if (value === undefined) return {};
  if (!isObject(value)) throw badRequest('changes debe ser un objeto');
  for (const [table, rows] of Object.entries(value)) {
    if (!Object.hasOwn(TABLES, table)) throw badRequest(`Tabla desconocida: ${table}`);
    if (!Array.isArray(rows)) throw badRequest(`changes.${table} debe ser una lista`);
    const { pk } = TABLES[table as TableName];
    rows.forEach((row, i) => {
      if (!isObject(row)) throw badRequest(`${table}[${i}] debe ser un objeto`);
      if (typeof row[pk] !== 'string' || row[pk] === '') throw badRequest(`${table}[${i}] no tiene ${pk}`);
      if (!Number.isSafeInteger(row.updated_at)) throw badRequest(`${table}[${i}] no tiene updated_at`);
    });
  }
  return value as Changes;
}

const literal = (v: string | number) => (typeof v === 'number' ? String(v) : `'${v}'`);

/**
 * Sentencias que guardan un lote del usuario. Una por tabla, sea cual sea el número de filas.
 *
 * - El dueño es siempre userId: si una fila trae user_id, ni se mira.
 * - La clave es (user_id, id): el conflicto solo puede darse con una fila propia.
 * - Las relaciones incluyen user_id: una fila que apunte a otra persona da 422.
 * - Gana el updated_at más reciente, así que reenviar un lote no cambia nada.
 * - synced_at siempre es mayor que cualquier otro del usuario en la tabla, aunque el reloj del
 *   servidor retroceda: ningún cambio puede quedar por detrás de un cursor ya entregado.
 */
export function upsertStatements(db: D1Database, userId: string, changes: Changes, now = Date.now()): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];

  for (const table of TABLE_NAMES) {
    const rows = changes[table];
    if (!rows?.length) continue;
    const { pk, columns, store } = TABLES[table];
    const target = store?.table ?? table;
    const names = Object.keys(store?.columns ?? columns);
    const stored = (c: string) => store?.columns[c] ?? c;
    const payload = JSON.stringify(rows);

    const values = names.map((c) => {
      const raw = `value->>'${c}'`;
      if (c === 'created_at') return `COALESCE(${raw}, value->>'updated_at')`;
      const fallback = columns[c];
      return fallback === null || fallback === undefined ? raw : `COALESCE(${raw}, ${literal(fallback)})`;
    });
    const updates = names.filter((c) => c !== pk && c !== 'created_at').map((c) => `${stored(c)} = excluded.${stored(c)}`);

    statements.push(
      db.prepare(
        `INSERT INTO ${target} (user_id, ${names.map(stored).join(', ')}, synced_at)
         SELECT ?1, ${values.join(', ')}, (SELECT MAX(?3, COALESCE(MAX(synced_at), 0) + 1) FROM ${target} WHERE user_id = ?1)
           FROM json_each(?2) WHERE true
         ON CONFLICT (user_id, ${stored(pk)}) DO UPDATE SET ${updates.join(', ')}, synced_at = excluded.synced_at
          WHERE excluded.updated_at > ${target}.updated_at`,
      ).bind(userId, payload, now),
    );

    if (table === 'exercises') statements.push(...secondaryStatements(db, userId, payload));
  }
  return statements;
}

/** Reescribe los músculos secundarios solo si la versión enviada es la que ha quedado guardada. */
function secondaryStatements(db: D1Database, userId: string, payload: string): D1PreparedStatement[] {
  const winners = `json_each(?2) j JOIN exercises e ON e.user_id = ?1 AND e.id = j.value->>'id' AND e.updated_at = j.value->>'updated_at'
                   WHERE json_type(j.value, '$.secondary_muscles') = 'array'`;
  return [
    db.prepare(`DELETE FROM exercise_secondary_muscles WHERE user_id = ?1 AND exercise_id IN (SELECT e.id FROM ${winners})`).bind(userId, payload),
    db.prepare(
      `INSERT INTO exercise_secondary_muscles (user_id, exercise_id, muscle_id, factor)
       SELECT ?1, w.id, m.value->>'muscle_id', COALESCE(m.value->>'factor', 0.5)
         FROM (SELECT e.id, j.value AS doc FROM ${winners}) w, json_each(w.doc, '$.secondary_muscles') m
        WHERE true
       ON CONFLICT (user_id, exercise_id, muscle_id) DO UPDATE SET factor = excluded.factor`,
    ).bind(userId, payload),
  ];
}
