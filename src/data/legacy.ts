/**
 * Paso de la base de un solo usuario ('gym') a la de la cuenta ('gym-<id>').
 *
 * Primero se copia y la original no se toca. Solo se borra cuando una sincronización ha
 * terminado sin nada pendiente y se ha comprobado que cada fila está en la nueva.
 * Se puede repetir las veces que haga falta: si la app se cierra a medias, sigue al abrirla.
 */
import Dexie from 'dexie';
import { getAdopting, getApiKey, setAdopting, setApiKey } from '../lib/prefs';
import { db, dbNameFor, GymDB, LEGACY_DB, pkOf, SYNC_TABLES } from './db';

/** ¿Hay datos de verdad de la versión anterior? Haberla abierto una vez no cuenta. */
export async function hasLegacyData(): Promise<boolean> {
  if (!(await Dexie.exists(LEGACY_DB))) return false;
  return withLegacy(async (old) => {
    for (const table of ['exercises', 'routines', 'workouts'] as const) if (await old.table(table).count()) return true;
    return false;
  });
}

async function withLegacy<T>(work: (old: GymDB) => Promise<T>): Promise<T> {
  const old = new GymDB(LEGACY_DB);
  try {
    return await work(old);
  } finally {
    old.close();
  }
}

/** Copia los datos a `target` sin pisar nada más nuevo. `fresh`: el servidor no tiene nada, hay que enviarlo todo. */
export async function copyLegacy(target: GymDB, fresh: boolean): Promise<void> {
  if (!(await Dexie.exists(LEGACY_DB))) return;
  await withLegacy(async (old) => {
    const tables = await Promise.all(SYNC_TABLES.map(async (t) => [t, await old.table(t).toArray()] as const));
    await target.transaction('rw', SYNC_TABLES.map((t) => target.table(t)), async () => {
      for (const [table, rows] of tables) {
        const there = await target.table(table).bulkGet(rows.map((r) => r[pkOf(table)]));
        await target.table(table).bulkPut(rows
          .filter((row, i) => !there[i] || there[i].updated_at < row.updated_at)
          .map((row) => (fresh && row.updated_at > 0 ? { ...row, dirty: 1 } : row)));
      }
    });
  });
}

/** Retira la base antigua y su clave si todo lo suyo ya está a salvo en la cuenta abierta. */
export async function retireLegacy(): Promise<void> {
  const owner = getAdopting();
  if (!owner || db.name !== dbNameFor(owner)) return;
  const target = db;
  if (await Dexie.exists(LEGACY_DB)) {
    const complete = await withLegacy(async (old) => {
      for (const table of SYNC_TABLES) {
        const rows = await old.table(table).toArray();
        const there = await target.table(table).bulkGet(rows.map((r) => r[pkOf(table)]));
        if (rows.some((row, i) => !there[i] || there[i].updated_at < row.updated_at)) return false;
      }
      return true;
    });
    if (!complete) return;
    await Dexie.delete(LEGACY_DB);
  }
  setApiKey(null);
  setAdopting(null);
}

/** Los datos antiguos son del administrador; sin clave guardada, de quien se registre en este móvil. */
export const belongsTo = (user: { is_admin: boolean }, justRegistered: boolean) => user.is_admin || (justRegistered && !getApiKey());
