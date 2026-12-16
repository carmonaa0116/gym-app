/**
 * Sincronización con el Worker (POST /api/sync).
 *
 * Todo se guarda primero en el móvil. Esto envía las filas pendientes (`dirty = 1`) en lotes
 * pequeños, padres antes que hijos, y baja lo nuevo con el cursor del servidor.
 * Gana siempre el updated_at más reciente, así que repetir un envío no estropea nada.
 */
import type { SyncCursor, SyncResponse, TableName } from '../../shared/types';
import { db as defaultDb, pkOf, SYNC_TABLES, type GymDB } from './db';

/** El Worker rechaza cuerpos de más de 1 MB */
const MAX_BATCH_BYTES = 700_000;

type Kind = 'noaccount' | 'auth' | 'rejected' | 'offline' | 'server';
export class SyncError extends Error {
  constructor(readonly kind: Kind, message: string) {
    super(message);
  }
}

export interface SyncDeps {
  db?: GymDB;
  baseUrl?: string;
  /** Cabeceras que dicen quién soy. null = aún no hay cuenta. La cookie la añade el navegador. */
  headers: () => Record<string, string> | null;
  fetchFn?: typeof fetch;
}

type Row = Record<string, any>;
interface Batch {
  changes: Partial<Record<TableName, Row[]>>;
  sent: { table: TableName; id: string; updated_at: number }[];
}

export async function countPending(db: GymDB = defaultDb): Promise<number> {
  const counts = await Promise.all(SYNC_TABLES.map((t) => db.table(t).where('dirty').equals(1).count()));
  return counts.reduce((a, b) => a + b, 0);
}

async function collectBatches(db: GymDB): Promise<Batch[]> {
  const batches: Batch[] = [];
  let current: Batch = { changes: {}, sent: [] };
  let bytes = 0;

  for (const table of SYNC_TABLES) {
    for (const stored of await db.table(table).where('dirty').equals(1).toArray()) {
      const { dirty: _d, synced_at: _s, ...row } = stored;
      const size = JSON.stringify(row).length + 1;
      if (bytes + size > MAX_BATCH_BYTES && current.sent.length) {
        batches.push(current);
        current = { changes: {}, sent: [] };
        bytes = 0;
      }
      (current.changes[table] ??= []).push(row);
      current.sent.push({ table, id: row[pkOf(table)], updated_at: row.updated_at });
      bytes += size;
    }
  }
  if (current.sent.length) batches.push(current);
  return batches;
}

/** Aplica lo recibido sin pisar cambios locales más nuevos y confirma lo enviado. */
async function apply(db: GymDB, res: SyncResponse, sent: Batch['sent']): Promise<number> {
  let pulled = 0;
  await db.transaction('rw', [...SYNC_TABLES.map((t) => db.table(t)), db.meta], async () => {
    for (const table of SYNC_TABLES) {
      const incoming = res.changes[table] as Row[] | undefined;
      if (!incoming?.length) continue;
      const pk = pkOf(table);
      const local = await db.table(table).bulkGet(incoming.map((r) => r[pk]));
      const keep: Row[] = [];
      incoming.forEach((row, i) => {
        if (local[i] && local[i]!.updated_at > row.updated_at) return;
        keep.push({ ...row, dirty: 0 });
      });
      await db.table(table).bulkPut(keep);
      pulled += keep.length;
    }
    // Lo enviado ya está en el servidor, salvo que se haya vuelto a editar mientras tanto
    for (const { table, id, updated_at } of sent) {
      const row = await db.table(table).get(id);
      if (row?.dirty && row.updated_at === updated_at) await db.table(table).update(id, { dirty: 0 });
    }
    await db.meta.put({ key: 'cursor', value: res.cursor });
  });
  return pulled;
}

export async function syncOnce(deps: SyncDeps): Promise<{ pushed: number; pulled: number }> {
  const db = deps.db ?? defaultDb;
  const identity = deps.headers();
  if (!identity) throw new SyncError('noaccount', 'Falta crear la cuenta');
  const doFetch = deps.fetchFn ?? fetch;

  const post = async (body: unknown): Promise<SyncResponse> => {
    let res: Response;
    try {
      res = await doFetch(`${deps.baseUrl ?? ''}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...identity },
        body: JSON.stringify(body),
      });
    } catch {
      throw new SyncError('offline', 'Sin conexión');
    }
    // 409: en este navegador ha entrado otra persona. Sus datos y estos no se mezclan
    if (res.status === 401 || res.status === 409) throw new SyncError('auth', 'Vuelve a entrar para sincronizar');
    if (!res.ok) {
      const detail = await res.json().then((j: any) => j?.error?.message as string | undefined, () => undefined);
      throw new SyncError(res.status < 500 ? 'rejected' : 'server', detail ?? `Error ${res.status}`);
    }
    return res.json();
  };

  let cursor = ((await db.meta.get('cursor'))?.value as SyncCursor | undefined) ?? {};
  let pushed = 0;
  let pulled = 0;
  let more = true;

  for (const batch of await collectBatches(db)) {
    const res = await post({ cursor, changes: batch.changes });
    pulled += await apply(db, res, batch.sent);
    cursor = res.cursor;
    pushed += batch.sent.length;
    more = res.has_more;
  }
  // Sin nada que enviar siempre se pregunta una vez; después, mientras queden páginas
  while (more) {
    const res = await post({ cursor, changes: {} });
    pulled += await apply(db, res, []);
    cursor = res.cursor;
    more = res.has_more;
  }
  return { pushed, pulled };
}
