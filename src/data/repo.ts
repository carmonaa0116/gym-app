import type { TableName } from '../../shared/types';
import { db as defaultDb, pkOf, type GymDB } from './db';

type AnyRow = Record<string, any>;
export type Batch = Partial<Record<TableName, AnyRow[]>>;

const listeners = new Set<() => void>();
/** Avisa de cada escritura local, para sincronizar poco después */
export const onLocalWrite = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/**
 * Guarda filas completas, de varias tablas a la vez y de forma atómica.
 * Marca cada fila como pendiente de enviar y garantiza que su updated_at sube siempre,
 * aunque el reloj del móvil vaya por detrás de lo ya guardado.
 */
export async function writeRows(batch: Batch, db: GymDB = defaultDb): Promise<void> {
  const tables = (Object.keys(batch) as TableName[]).filter((t) => batch[t]?.length);
  if (!tables.length) return;
  await db.transaction('rw', tables.map((t) => db.table(t)), async () => {
    const now = Date.now();
    for (const table of tables) {
      const store = db.table(table);
      const rows = batch[table]!;
      const previous = await store.bulkGet(rows.map((r) => r[pkOf(table)]));
      await store.bulkPut(rows.map((row, i) => ({ ...row, updated_at: Math.max(now, (previous[i]?.updated_at ?? 0) + 1), dirty: 1 })));
    }
  });
  listeners.forEach((fn) => fn());
}

/** Cambia campos de filas ya guardadas. */
export async function updateRows(
  table: TableName,
  ids: string[],
  change: AnyRow | ((row: AnyRow) => AnyRow),
  db: GymDB = defaultDb,
): Promise<void> {
  const rows = (await db.table(table).bulkGet(ids)).filter((r): r is AnyRow => !!r);
  await writeRows({ [table]: rows.map((r) => ({ ...r, ...(typeof change === 'function' ? change(r) : change) })) }, db);
}

/** Borrado lógico: el borrado también se sincroniza y se puede deshacer. */
export const softDelete = (table: TableName, ids: string[], db: GymDB = defaultDb) =>
  updateRows(table, ids, { deleted_at: Date.now() }, db);

export const restore = (table: TableName, ids: string[], db: GymDB = defaultDb) =>
  updateRows(table, ids, { deleted_at: null }, db);

// ---------- Ajustes y metadatos ----------

export async function getMeta<T>(key: string, db: GymDB = defaultDb): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export const setMeta = (key: string, value: unknown, db: GymDB = defaultDb) => db.meta.put({ key, value });

export async function getSetting<T>(key: string, fallback: T, db: GymDB = defaultDb): Promise<T> {
  const row = await db.settings.get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export const saveSetting = (key: string, value: unknown, db: GymDB = defaultDb) =>
  writeRows({ settings: [{ key, value: JSON.stringify(value) }] }, db);
