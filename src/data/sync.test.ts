import { describe, expect, it } from 'vitest';
import { writeRows, updateRows } from './repo';
import { countPending, syncOnce, SyncError } from './sync';
import { baseUrl, cookie, entryRow, exerciseRow, freshDb, server, setRow, workoutRow } from './testkit';

const deps = (db = freshDb(), extra: Partial<Parameters<typeof syncOnce>[0]> = {}) => ({ db, baseUrl: baseUrl(), headers: cookie, ...extra });
const uid = () => crypto.randomUUID();

describe('sincronización con el Worker real', () => {
  it('envía lo escrito sin conexión, lo marca como enviado y otro móvil lo recibe', async () => {
    const a = deps();
    const exId = uid();
    await writeRows({ exercises: [exerciseRow(exId, { name: 'Press banca' })] }, a.db);
    expect(await countPending(a.db)).toBe(1);

    const result = await syncOnce(a);
    expect(result.pushed).toBe(1);
    expect(await countPending(a.db)).toBe(0);

    const b = deps();
    await syncOnce(b);
    const copy = await b.db.exercises.get(exId);
    expect(copy?.name).toBe('Press banca');
    expect(copy?.dirty).toBe(0);
    // los 10 grupos musculares del servidor también llegan
    expect(await b.db.muscle_groups.count()).toBe(10);
  });

  it('gana la edición más reciente, vengan de donde vengan', async () => {
    const a = deps();
    const b = deps();
    const id = uid();
    await writeRows({ exercises: [exerciseRow(id, { name: 'Original' })] }, a.db);
    await syncOnce(a);
    await syncOnce(b);

    await updateRows('exercises', [id], { name: 'Desde A' }, a.db);
    await new Promise((r) => setTimeout(r, 5));
    await updateRows('exercises', [id], { name: 'Desde B (más nueva)' }, b.db);
    await syncOnce(b);
    await syncOnce(a);
    await syncOnce(b);

    expect((await a.db.exercises.get(id))?.name).toBe('Desde B (más nueva)');
    expect((await b.db.exercises.get(id))?.name).toBe('Desde B (más nueva)');
  });

  it('un cambio hecho mientras se sincroniza no se da por enviado', async () => {
    const a = deps();
    const id = uid();
    await writeRows({ exercises: [exerciseRow(id, { name: 'v1' })] }, a.db);

    const slowFetch: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      await updateRows('exercises', [id], { name: 'v2 editado durante el envío' }, a.db);
      return res;
    };
    await syncOnce({ ...a, fetchFn: slowFetch });
    expect(await countPending(a.db)).toBe(1);

    await syncOnce(a);
    expect(await countPending(a.db)).toBe(0);
    const remote = await server<{ exercises: { id: string; name: string }[] }>('/api/exercises').then((r: any) => (r.exercises ?? r).find((e: any) => e.id === id));
    expect(remote.name).toBe('v2 editado durante el envío');
  });

  it('los borrados también se sincronizan', async () => {
    const a = deps();
    const b = deps();
    const id = uid();
    await writeRows({ exercises: [exerciseRow(id)] }, a.db);
    await syncOnce(a);
    await syncOnce(b);
    await updateRows('exercises', [id], { deleted_at: Date.now() }, a.db);
    await syncOnce(a);
    await syncOnce(b);
    expect((await b.db.exercises.get(id))?.deleted_at).toBeGreaterThan(0);
  });

  it('con la sesión caducada avisa y no pierde nada', async () => {
    const a = deps(freshDb(), { headers: () => ({ Cookie: '__Host-gym=caducada' }) });
    await writeRows({ exercises: [exerciseRow(uid())] }, a.db);
    await expect(syncOnce(a)).rejects.toMatchObject({ kind: 'auth' });
    expect(await countPending(a.db)).toBe(1);
  });

  it('sin cuenta no intenta nada', async () => {
    await expect(syncOnce(deps(freshDb(), { headers: () => null }))).rejects.toBeInstanceOf(SyncError);
  });

  it('sin conexión deja todo pendiente para reintentar', async () => {
    const a = deps(freshDb(), { fetchFn: () => Promise.reject(new TypeError('Failed to fetch')) });
    await writeRows({ exercises: [exerciseRow(uid())] }, a.db);
    await expect(syncOnce(a)).rejects.toMatchObject({ kind: 'offline' });
    expect(await countPending(a.db)).toBe(1);
  });

  it('un lote rechazado por el servidor se marca como "rejected" y sigue pendiente', async () => {
    const a = deps();
    await writeRows({ exercises: [exerciseRow(uid(), { primary_muscle: 'no-existe', tracking_type: 'raro' as any })] }, a.db);
    await expect(syncOnce(a)).rejects.toMatchObject({ kind: 'rejected' });
    expect(await countPending(a.db)).toBe(1);
  });

  it('descarga por páginas lo que supera una página del servidor', async () => {
    const a = deps();
    const exId = uid();
    const wId = uid();
    const weId = uid();
    await writeRows({
      exercises: [exerciseRow(exId)],
      workouts: [workoutRow(wId, '2026-12-01')],
      workout_exercises: [entryRow(weId, wId, exId)],
      sets: Array.from({ length: 1200 }, (_, i) => setRow(uid(), weId, i)),
    }, a.db);
    await syncOnce(a);

    const b = deps();
    const { pulled } = await syncOnce(b);
    // El servidor de pruebas lo comparten otras suites: se cuenta solo lo de este test
    expect(await b.db.sets.where('workout_exercise_id').equals(weId).count()).toBe(1200);
    expect(pulled).toBeGreaterThanOrEqual(1200);
    expect(await countPending(b.db)).toBe(0);
  });

  it('repetir la sincronización no cambia nada', async () => {
    const a = deps();
    await writeRows({ exercises: [exerciseRow(uid())] }, a.db);
    await syncOnce(a);
    const before = await a.db.exercises.toArray();
    const again = await syncOnce(a);
    expect(again.pushed).toBe(0);
    expect(await a.db.exercises.toArray()).toEqual(before);
  });
});
