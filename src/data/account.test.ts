import Dexie from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accessStore } from './access';
import { changePassword, claim, createInvite, deleteAccount, login, logout, openSavedAccess, register, resetPassword } from './account';
import { db, deleteOpenDb, GymDB, openDb } from './db';
import { writeRows } from './repo';
import { countPending } from './sync';
import { syncNow, syncStatus } from './sync-runner';
import { baseUrl, cookie, entryRow, exerciseRow, setRow, workoutRow } from './testkit';

const PASS = 'contraseña larga';
let n = 0;
const newName = () => `u${Date.now().toString(36)}${n++}`.slice(0, 20);
const uid = () => crypto.randomUUID();

/** Un navegador: su almacenamiento, sus cookies y si hay red. */
let online = true;
let jar = '';
const requests: { path: string; headers: Headers }[] = [];
beforeEach(async () => {
  for (const name of await Dexie.getDatabaseNames()) if (name === 'gym' || name.startsWith('gym-')) await Dexie.delete(name);
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  });
  online = true;
  jar = '';
  requests.length = 0;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', Object.assign(async (path: string, init: RequestInit = {}) => {
    if (!online) throw new TypeError('Failed to fetch');
    const headers = new Headers(init.headers);
    if (jar) headers.set('Cookie', jar);
    requests.push({ path, headers });
    const res = await realFetch(baseUrl() + path, { ...init, headers });
    const set = res.headers.get('Set-Cookie');
    if (set) jar = set.includes('Max-Age=0') ? '' : set.split(';')[0]!;
    return res;
  }, { real }));
  accessStore.set({ kind: 'none' });
});
const realFetch = globalThis.fetch;

/** Invitación creada por el administrador de prueba, desde otro sitio */
const invitation = async (body: object = { kind: 'signup' }) =>
  (await (await realFetch(`${baseUrl()}/api/invites`, { method: 'POST', headers: { ...cookie(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as { code: string }).code;
const join = async (username = newName()) => {
  const result = await register({ code: await invitation(), username, name: username, password: PASS });
  result.enter();
  return { username, recovery: result.recovery_code };
};
const train = async (exercise = 'base-press-banca') => {
  const [w, we, s] = [uid(), uid(), uid()];
  await writeRows({ exercises: [exerciseRow(exercise, { name: 'Press banca' })], workouts: [workoutRow(w, '2026-12-14')], workout_exercises: [entryRow(we, w, exercise)], sets: [setRow(s, we, 0)] });
  return s;
};
const account = () => { const a = accessStore.get(); return a.kind === 'account' ? a.account : null; };

describe('cuentas en el móvil', () => {
  it('al registrarse abre una base propia y al volver a abrir la app sigue dentro, también sin red', async () => {
    const { username, recovery } = await join();
    expect(recovery).toMatch(/^(\w{4}-){3}\w{4}$/);
    expect(db.name).toBe(`gym-${account()!.id}`);
    const set = await train();

    online = false;
    accessStore.set({ kind: 'none' });
    await openSavedAccess();
    expect(account()?.username).toBe(username);
    expect(await db.sets.get(set)).toBeTruthy();
  });

  it('la contraseña no sale del móvil', async () => {
    const spy = vi.fn();
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => { spy(String(init.body)); return inner(path, init); });
    const { username } = await join();
    await logout();
    await login(username, PASS);
    expect(spy.mock.calls.length).toBeGreaterThan(2);
    expect(JSON.stringify(spy.mock.calls)).not.toContain(PASS);
  });

  it('en un móvil nuevo, al entrar ya están los datos', async () => {
    const { username } = await join();
    const set = await train();
    expect(await logout()).toBe('done');
    await login(username, PASS);
    expect(await db.sets.get(set)).toMatchObject({ dirty: 0 });
  });

  it('dos cuentas en el mismo móvil nunca se mezclan, aunque usen los mismos ejercicios', async () => {
    const a = await join();
    const setA = await train();
    await syncNow();
    const dbA = db.name;

    // Sin cerrar sesión: caduca y entra otra persona
    await join();
    expect(db.name).not.toBe(dbA);
    expect(await db.sets.count()).toBe(0);
    const setB = await train();
    await syncNow();
    expect(syncStatus.get().state).toBe('idle');

    await login(a.username, PASS);
    expect(db.name).toBe(dbA);
    expect((await db.sets.toArray()).map((s) => s.id)).toEqual([setA]);
    expect(setB).not.toBe(setA);
  });

  it('los cambios sin enviar de una cuenta no se suben con la sesión de otra', async () => {
    await join();
    const a = account()!;
    const cookieA = jar;
    const dbA = db.name;
    await syncNow();
    await join();
    const cookieB = jar;

    // Otra pestaña dejó la cookie de B, pero esta sigue con los datos de A
    openDb(dbA);
    accessStore.set({ kind: 'account', account: a });
    jar = cookieB;
    await writeRows({ exercises: [exerciseRow(uid())] }, db);
    await syncNow();
    expect(syncStatus.get().state).toBe('auth');
    expect(await countPending()).toBeGreaterThan(0);
    expect(cookieA).not.toBe(cookieB);
  });

  it('con la sesión caducada se sigue entrenando y, al volver a entrar, se sube todo', async () => {
    const { username } = await join();
    jar = '__Host-gym=caducada';
    const set = await train();
    await syncNow();
    expect(syncStatus.get().state).toBe('auth');
    expect(await db.sets.get(set)).toMatchObject({ dirty: 1 });

    await login(username, PASS);
    await syncNow();
    expect(await countPending()).toBe(0);
    expect(await db.sets.get(set)).toMatchObject({ dirty: 0 });
  });

  it('contraseña equivocada: avisa y no cambia nada', async () => {
    const { username } = await join();
    const before = db.name;
    await expect(login(username, 'equivocada')).rejects.toThrow('El usuario o la contraseña no son correctos');
    expect([db.name, account()?.username]).toEqual([before, username]);
  });

  it('contraseña olvidada: con el código de recuperación se entra con otra', async () => {
    const { username, recovery } = await join();
    await logout();
    const r = await resetPassword({ username, code: recovery, password: 'otra contraseña' });
    expect(r.recovery_code).not.toBe(recovery);
    r.enter();
    expect(account()?.username).toBe(username);
    await changePassword('otra contraseña', PASS);
    await logout();
    await login(username, PASS);
  });
});

describe('cerrar sesión y borrar la cuenta', () => {
  it('sube lo pendiente antes de borrar los datos del móvil', async () => {
    const { username } = await join();
    const name = db.name;
    const set = await train();
    expect(await logout()).toBe('done');
    expect(accessStore.get().kind).toBe('none');
    expect(await Dexie.exists(name)).toBe(false);
    await login(username, PASS);
    expect(await db.sets.get(set)).toBeTruthy();
  });

  it('sin red, o con la sesión caducada y cambios pendientes, no borra nada', async () => {
    await join();
    const set = await train();
    online = false;
    expect(await logout()).toBe('pending');
    online = true;
    jar = '__Host-gym=caducada';
    expect(await logout()).toBe('pending');
    expect(account()).toBeTruthy();
    expect(await db.sets.get(set)).toBeTruthy();
  });

  it('con todo subido pero sin red, espera: la sesión seguiría abierta en el servidor', async () => {
    await join();
    await syncNow();
    online = false;
    expect(await logout()).toBe('offline');
    expect(account()).toBeTruthy();
  });

  it('borrar la cuenta la elimina del servidor y del móvil', async () => {
    const { username } = await join();
    const name = db.name;
    await train();
    await expect(deleteAccount('otro')).rejects.toThrow();
    expect(await Dexie.exists(name)).toBe(true);
    await deleteAccount(username);
    expect(await Dexie.exists(name)).toBe(false);
    expect(accessStore.get().kind).toBe('none');
    await expect(login(username, PASS)).rejects.toThrow();
  });
});

describe('datos de la versión de un solo usuario', () => {
  /** La app anterior: base 'gym' con algo sin sincronizar */
  const oldPhone = async (key: string | null, dirty: 0 | 1 = 0) => {
    const old = new GymDB('gym');
    const [w, we, s1, s2] = [uid(), uid(), uid(), uid()];
    await old.exercises.bulkPut([{ ...exerciseRow('base-press-banca', { updated_at: 5 }), dirty }]);
    await old.workouts.bulkPut([{ ...workoutRow(w, '2026-12-14', { updated_at: 5 }), dirty }]);
    await old.workout_exercises.bulkPut([{ ...entryRow(we, w, 'base-press-banca'), updated_at: 5, dirty }]);
    await old.sets.bulkPut([{ ...setRow(s1, we, 0, { updated_at: 5 }), dirty: 1 }, { ...setRow(s2, we, 1, { updated_at: 5 }), dirty: 1 }]);
    old.close();
    if (key) localStorage.setItem('gym.key', key);
    return [s1, s2].sort();
  };

  it('la app sigue funcionando igual hasta crear la cuenta', async () => {
    const sets = await oldPhone('una-clave');
    await openSavedAccess();
    expect(accessStore.get().kind).toBe('legacy');
    expect((await db.sets.toArray()).map((s) => s.id).sort()).toEqual(sets);
    await syncNow();
    expect(requests.at(-1)!.headers.get('X-API-KEY')).toBe('una-clave');
  });

  it('una base antigua vacía no cuenta: se pide entrar', async () => {
    const old = new GymDB('gym');
    await old.open();
    old.close();
    await openSavedAccess();
    expect(accessStore.get().kind).toBe('none');
  });

  it('al crear una cuenta pasa todo a ella y solo entonces retira la base antigua', async () => {
    const sets = await oldPhone(null);
    await openSavedAccess();
    const r = await register({ code: await invitation(), username: newName(), name: 'x', password: PASS });
    online = false;
    r.enter();
    expect((await db.sets.toArray()).map((s) => s.id).sort()).toEqual(sets);
    await syncNow();
    expect(await Dexie.exists('gym')).toBe(true); // sin confirmar en el servidor, no se toca
    online = true;
    await syncNow();
    expect(await countPending()).toBe(0);
    expect(await Dexie.exists('gym')).toBe(false);
    expect((await db.sets.toArray()).map((s) => s.id).sort()).toEqual(sets);
  });

  it('si la app se cierra a mitad del paso, lo termina al volver a abrirla', async () => {
    const sets = await oldPhone(null);
    await openSavedAccess();
    await register({ code: await invitation(), username: newName(), name: 'x', password: PASS });
    const { id } = JSON.parse(localStorage.getItem('gym.account')!);
    await deleteOpenDb();
    await openSavedAccess();
    expect(account()?.id).toBe(id);
    expect((await db.sets.toArray()).map((s) => s.id).sort()).toEqual(sets);
  });

  it('si en ese móvil entra otra persona, los datos con clave no se le pasan ni se borran', async () => {
    await oldPhone('clave-del-administrador');
    await openSavedAccess();
    await join();
    expect(await db.sets.count()).toBe(0);
    await syncNow();
    expect(await Dexie.exists('gym')).toBe(true);
  });

  it('con la cuenta ya creada en otro móvil, la clave no sirve y se explica', async () => {
    await oldPhone('clave-e2e');
    await openSavedAccess();
    await expect(claim({ key: 'clave-e2e', username: 'otro', name: 'x', password: PASS })).rejects.toThrow(/Tu cuenta ya está creada/);
    expect(accessStore.get().kind).toBe('legacy');
  });

  it('entonces se entra con el usuario y lo que tenía sin enviar se conserva y se sube', async () => {
    const sets = await oldPhone('clave-e2e', 1);
    await openSavedAccess();
    await login('jefe', PASS);
    await syncNow();
    const mine = await db.sets.bulkGet(sets);
    expect(mine.map((s) => s?.dirty)).toEqual([0, 0]);
    expect(await Dexie.exists('gym')).toBe(false);
    expect(localStorage.getItem('gym.key')).toBeNull();
    const { code } = await createInvite({ kind: 'signup' });
    expect(code).toMatch(/^(\w{4}-){3}\w{4}$/);
  });
});
