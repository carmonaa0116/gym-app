/** Entrar, salir y todo lo que cambia la cuenta. Decide qué base local se abre. */
import { derivePassword, normalizeUsername, type Account, type AvatarColor, type Invite, type SessionInfo } from '../../shared/account';
import type { FriendProfile, Member } from '../../shared/group';
import { getAdopting, getApiKey, loadAccount, saveAccount, setAdopting } from '../lib/prefs';
import { closeAllOverlays } from '../lib/nav';
import { stopRest } from '../lib/rest-timer';
import { accessStore } from './access';
import { ApiError, isOffline, request } from './api';
import { db, dbNameFor, deleteOpenDb, LEGACY_DB, openDb } from './db';
import { belongsTo, copyLegacy, hasLegacyData } from './legacy';
import { getMeta } from './repo';
import { countPending, syncOnce } from './sync';
import { resetSyncStatus, syncNow } from './sync-runner';

const FIRST_SYNC_MS = 15_000;

/** Al arrancar. No usa la red: quien ya había entrado entrena aunque no haya cobertura. */
export async function openSavedAccess(): Promise<void> {
  const account = loadAccount();
  if (account) {
    openDb(dbNameFor(account.id));
    if (getAdopting() === account.id) await copyLegacy(db, !account.is_admin);
    accessStore.set({ kind: 'account', account });
  } else if (getApiKey() || (await hasLegacyData())) {
    openDb(LEGACY_DB);
    accessStore.set({ kind: 'legacy' });
  } else {
    accessStore.set({ kind: 'none' });
  }
}

/** Abre la base de la cuenta. Desde aquí, aunque se cierre la app, al volver ya está dentro. */
async function settle(account: Account, justRegistered: boolean): Promise<void> {
  if (belongsTo(account, justRegistered) && (await hasLegacyData())) setAdopting(account.id);
  if (loadAccount()?.id !== account.id) stopRest(); // el descanso en marcha era de otra persona
  saveAccount(account);
  openDb(dbNameFor(account.id));
  if (getAdopting() === account.id) await copyLegacy(db, !account.is_admin);
}

function show(account: Account): void {
  resetSyncStatus();
  closeAllOverlays();
  accessStore.set({ kind: 'account', account });
}

interface Entered { user: Account; recovery_code: string }
export interface Welcome {
  recovery_code: string;
  /** Pasa a la app. Aparte, para enseñar antes el código de recuperación */
  enter: () => void;
}

export async function login(typed: string, password: string): Promise<void> {
  const username = normalizeUsername(typed);
  const { user } = await request<{ user: Account }>('POST', '/auth/login', { username, password: await derivePassword(username, password) }, null);
  await settle(user, false);
  await firstSync(user);
  show(user);
  void syncNow();
}

interface NewAccount { username: string; name: string; password: string; color?: AvatarColor }

export async function register({ code, ...data }: NewAccount & { code: string }): Promise<Welcome> {
  return begin('/auth/register', { ...data, code }, null, true);
}

/** El administrador crea su cuenta, una sola vez, con la API_KEY del servidor. */
export async function claim({ key, ...data }: NewAccount & { key: string }): Promise<Welcome> {
  try {
    return await begin('/auth/claim', { ...data }, { 'X-API-KEY': key }, true);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthorized' && !/clave/i.test(error.message)) {
      throw new ApiError(401, 'already_claimed', 'Tu cuenta ya está creada. Entra con tu usuario y contraseña');
    }
    throw error;
  }
}

export async function resetPassword(data: { username: string; code: string; password: string }): Promise<Welcome> {
  return begin('/auth/reset', data, null, false);
}

async function begin(path: string, data: { username: string; password: string; [field: string]: unknown }, headers: Record<string, string> | null, isNew: boolean): Promise<Welcome> {
  const username = normalizeUsername(data.username);
  const password = await derivePassword(username, data.password);
  const { user, recovery_code } = await request<Entered>('POST', path, { ...data, username, password }, headers);
  await settle(user, isNew);
  if (!isNew) await firstSync(user);
  return { recovery_code, enter: () => { show(user); void syncNow(); } };
}

/** En un móvil nuevo, baja los datos antes de entrar. Si falla o tarda, se entra igual y sigue por detrás. */
async function firstSync(user: Account): Promise<void> {
  if (await getMeta('cursor')) return;
  const download = syncOnce({ db, headers: () => ({ 'X-Account': user.id }) }).catch(() => undefined);
  await Promise.race([download, new Promise((resolve) => setTimeout(resolve, FIRST_SYNC_MS))]);
}

/**
 * Sale y borra los datos de este móvil, pero solo si todo está ya en el servidor.
 * 'pending': queda algo sin subir · 'offline': sin red no se puede cerrar la sesión del servidor.
 */
export async function logout(): Promise<'done' | 'pending' | 'offline'> {
  await syncNow();
  if (await countPending()) return 'pending';
  try {
    await request('POST', '/auth/logout');
  } catch (error) {
    if (isOffline(error)) return 'offline';
    // 401 o 409: esa sesión ya no está abierta en este navegador
    if (!(error instanceof ApiError) || (error.status !== 401 && error.status !== 409)) throw error;
  }
  await forget();
  return 'done';
}

export async function deleteAccount(username: string): Promise<void> {
  await request('DELETE', '/auth/me', { username });
  await forget();
}

async function forget(): Promise<void> {
  saveAccount(null);
  stopRest();
  closeAllOverlays();
  accessStore.set({ kind: 'none' }); // primero se desmontan las pantallas que leen la base
  resetSyncStatus();
  await deleteOpenDb();
}

// ---------- Ajustes de la cuenta ----------

function update(account: Account): void {
  saveAccount(account);
  accessStore.set({ kind: 'account', account });
}

const me = (): Account => {
  const access = accessStore.get();
  if (access.kind !== 'account') throw new Error('No hay ninguna cuenta abierta');
  return access.account;
};

export const refreshAccount = async () => update((await request<{ user: Account }>('GET', '/auth/me')).user);
export const editProfile = async (change: { name?: string; color?: AvatarColor; is_private?: boolean }) => update((await request<{ user: Account }>('PATCH', '/auth/me', change)).user);

export async function changePassword(current: string, next: string): Promise<void> {
  const { username } = me();
  const [a, b] = await Promise.all([derivePassword(username, current), derivePassword(username, next)]);
  await request('POST', '/auth/password', { current: a, password: b });
}

export const newRecoveryCode = async (current: string) =>
  (await request<{ recovery_code: string }>('POST', '/auth/recovery', { current: await derivePassword(me().username, current) })).recovery_code;

export const listSessions = () => request<SessionInfo[]>('GET', '/auth/sessions');
export const closeSession = (id: string) => request('DELETE', `/auth/sessions/${id}`);

export const listMembers = () => request<Member[]>('GET', '/group');
export const getFriend = (username: string) => request<FriendProfile>('GET', `/group/${encodeURIComponent(username)}`);

export const listInvites = () => request<Invite[]>('GET', '/invites');
export const createInvite = (body: { kind: 'signup' } | { kind: 'reset'; username: string }) => request<Invite & { code: string }>('POST', '/invites', body);
export const cancelInvite = (id: string) => request('DELETE', `/invites/${id}`);
