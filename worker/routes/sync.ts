import type { SyncCursor, SyncResponse, TableName } from '../../shared/types';
import { badRequest, isObject, json, readJson, type Env } from '../lib/http';
import { decodeRow, parseChanges, selectOwn, TABLE_NAMES, TABLES, upsertStatements, type Row } from '../lib/tables';

/** Filas por tabla y petición. Mantiene cada respuesta dentro de los 10 ms de CPU del plan gratuito. */
const PAGE_SIZE = 500;

/**
 * POST /api/sync — el único endpoint que necesita el móvil en el día a día.
 * Sube los cambios pendientes y baja los nuevos en una sola transacción:
 * o entra el lote entero o no entra nada.
 */
export async function sync(request: Request, env: Env, userId: string): Promise<Response> {
  const body = await readJson(request);
  const changes = parseChanges(body.changes);
  const cursor = parseCursor(body.cursor);

  const writes = upsertStatements(env.DB, userId, changes);
  const reads = TABLE_NAMES.map((table) => {
    const { pk } = TABLES[table];
    const [at, id] = cursor[table] ?? [-1, ''];
    return env.DB.prepare(
      `${selectOwn(table)} AND (synced_at, ${pk}) > (?2, ?3) ORDER BY synced_at, ${pk} LIMIT ${PAGE_SIZE}`,
    ).bind(userId, at, id);
  });

  const results = (await env.DB.batch<Row>([...writes, ...reads])).slice(writes.length);

  const response: SyncResponse = { cursor: { ...cursor }, changes: {}, has_more: false };
  TABLE_NAMES.forEach((table, i) => {
    const rows = results[i]!.results.map(decodeRow);
    const last = rows.at(-1);
    if (!last) return;
    (response.changes as Record<TableName, Row[]>)[table] = rows;
    response.cursor[table] = [last.synced_at, last[TABLES[table].pk]];
    if (rows.length === PAGE_SIZE) response.has_more = true;
  });
  return json(response);
}

function parseCursor(value: unknown): SyncCursor {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) throw badRequest('cursor debe ser un objeto');
  for (const [table, position] of Object.entries(value)) {
    const valid = Object.hasOwn(TABLES, table) && Array.isArray(position) && position.length === 2
      && Number.isSafeInteger(position[0]) && typeof position[1] === 'string';
    if (!valid) throw badRequest(`cursor.${table} no es válido`);
  }
  return value as SyncCursor;
}
