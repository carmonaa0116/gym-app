import type { TableName } from '../../shared/types';
import { badRequest, type Env } from '../lib/http';
import { rowAsJson, TABLE_NAMES, TABLES } from '../lib/tables';
import { localToday } from './analytics';

const ROWS_PER_PAGE = 2000;
const WORKOUTS_PER_PAGE = 200;

/**
 * GET /api/export?format=json|csv
 * json: copia completa y restaurable. csv: una fila por serie, para Excel.
 * SQLite monta el texto y el Worker solo lo retransmite, para gastar poca CPU.
 *
 * Con varios años de datos el JSON completo puede pasar de los 10 ms de CPU del plan
 * gratuito. Por eso el botón de la app exporta la copia del móvil, que no tiene límite.
 */
export function exportData(env: Env, url: URL): Response {
  const format = url.searchParams.get('format') ?? 'json';
  if (format !== 'json' && format !== 'csv') throw badRequest('format debe ser json o csv');

  return new Response(toStream(format === 'json' ? jsonParts(env) : csvParts(env)), {
    headers: {
      'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="gym-${localToday(env)}.${format}"`,
      'Cache-Control': 'no-store',
    },
  });
}

/** Si una consulta falla a mitad, la descarga se corta: nunca parece completa sin estarlo. */
function toStream(parts: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await parts.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
  });
}

async function* jsonParts(env: Env): AsyncGenerator<string> {
  yield `{"version":1,"exported_at":${Date.now()},"tables":{`;
  for (const [i, table] of TABLE_NAMES.entries()) {
    yield `${i ? ',' : ''}"${table}":[`;
    let first = true;
    for await (const rows of jsonPages(env, table)) {
      yield (first ? '' : ',') + rows;
      first = false;
    }
    yield ']';
  }
  yield '}}';
}

/** Páginas de una tabla como objetos JSON separados por comas, sin corchetes. */
async function* jsonPages(env: Env, table: TableName): AsyncGenerator<string> {
  const { pk } = TABLES[table];
  let after = '';
  while (true) {
    const page = await env.DB.prepare(
      `SELECT group_concat(doc, ',') AS rows, MAX(pk) AS last, COUNT(*) AS n
         FROM (SELECT ${rowAsJson(table)} AS doc, ${pk} AS pk FROM ${table} WHERE ${pk} > ? ORDER BY ${pk} LIMIT ${ROWS_PER_PAGE})`,
    ).bind(after).first<{ rows: string; last: string; n: number }>();
    if (!page?.n) return;
    yield page.rows;
    if (page.n < ROWS_PER_PAGE) return;
    after = page.last;
  }
}

// ---------- CSV: separador ';', coma decimal y BOM, como espera Excel en español ----------

const text = (sql: string) =>
  `CASE WHEN ${sql} GLOB '*[;"' || char(10, 13) || ']*' THEN '"' || replace(${sql}, '"', '""') || '"' ELSE ${sql} END`;
const number = (sql: string, decimals = 2) =>
  `CASE WHEN ${sql} IS NULL THEN '' ELSE replace(printf('%.12g', ROUND(${sql}, ${decimals})), '.', ',') END`;

const CSV_COLUMNS: [header: string, sql: string][] = [
  ['fecha', 'm.local_date'],
  ['entreno', text('w.name')],
  ['ejercicio', text('e.name')],
  ['musculo', text('g.name')],
  ['serie', 'm.position + 1'],
  ['tipo', `CASE m.set_type WHEN 'warmup' THEN 'calentamiento' WHEN 'working' THEN 'efectiva' WHEN 'drop' THEN 'drop-set' ELSE 'al fallo' END`],
  ['peso_kg', number('m.weight_kg')],
  ['reps', number('m.reps')],
  ['segundos', number('m.duration_sec')],
  ['rir', number('m.rir')],
  ['carga_kg', number('m.load_kg')],
  ['tonelaje_kg', number('m.tonnage_kg')],
  ['e1rm_kg', number('m.e1rm_kg', 1)],
];

async function* csvParts(env: Env): AsyncGenerator<string> {
  yield `﻿${CSV_COLUMNS.map(([header]) => header).join(';')}\r\n`;

  const line = CSV_COLUMNS.map(([, sql]) => `(${sql})`).join(` || ';' || `);
  let after: [number, string] = [-1, ''];
  while (true) {
    const page: { lines: string | null; last_at: number; last_id: string; n: number } | null = await env.DB.prepare(
      `WITH page AS MATERIALIZED (
         SELECT id, started_at FROM workouts
          WHERE deleted_at IS NULL AND (started_at, id) > (?1, ?2)
          ORDER BY started_at, id LIMIT ${WORKOUTS_PER_PAGE})
       SELECT (SELECT COUNT(*) FROM page) AS n,
              (SELECT started_at FROM page ORDER BY started_at DESC, id DESC LIMIT 1) AS last_at,
              (SELECT id FROM page ORDER BY started_at DESC, id DESC LIMIT 1) AS last_id,
              (SELECT group_concat(line, char(13, 10)) FROM (
                 SELECT ${line} AS line
                   FROM page p
                   JOIN workouts w ON w.id = p.id
                  CROSS JOIN v_set_metrics m ON m.workout_id = p.id
                   JOIN workout_exercises we ON we.id = m.workout_exercise_id
                   JOIN exercises e ON e.id = m.exercise_id
                   JOIN muscle_groups g ON g.id = e.primary_muscle
                  ORDER BY p.started_at, p.id, we.position, m.position)) AS lines`,
    ).bind(...after).first();
    if (!page?.n) return;
    if (page.lines) yield `${page.lines}\r\n`;
    if (page.n < WORKOUTS_PER_PAGE) return;
    after = [page.last_at, page.last_id];
  }
}
