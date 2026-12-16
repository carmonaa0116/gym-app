import { AVATAR_COLORS, NAME_MAX, normalizeUsername, USERNAME_RULE, type Account, type AvatarColor, type SessionInfo } from '../../shared/account';
import { ADMIN_ID, expiredCookie, keyOwner, newSession, toAccount, type Session } from '../lib/auth';
import { hash, hashCode, newCode, sameSecret } from '../lib/crypto';
import { badRequest, HttpError, json, notFound, readJson, type Env } from '../lib/http';
import { startAttempt } from '../lib/throttle';

type Body = Record<string, unknown>;

const noContent = (headers?: HeadersInit) => new Response(null, { status: 204, headers });
const withCookie = (response: Response, cookie: string) => {
  response.headers.append('Set-Cookie', cookie);
  return response;
};

// ---------- Sin haber entrado ----------

/** Rutas de /api/auth que no piden sesión. undefined = no es una de ellas. */
export async function publicAuth(request: Request, env: Env, action: string | undefined): Promise<Response | undefined> {
  if (request.method !== 'POST') return undefined;
  if (action === 'login') return login(request, env);
  if (action === 'register') return register(request, env);
  if (action === 'reset') return resetPassword(request, env);
  if (action === 'claim') return claim(request, env);
  return undefined;
}

async function login(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const username = normalizeUsername(text(body, 'username'));
  const given = await hash(derivedPassword(body, 'password'));
  const attempt = await startAttempt(env, request, `user:${username}`);

  const row = await env.DB.prepare('SELECT * FROM users WHERE username = ? AND password_hash IS NOT NULL').bind(username).first<Body>();
  // Mismo mensaje y mismo trabajo exista o no el usuario
  const ok = await sameSecret(given, String(row?.password_hash ?? ''));
  if (!row || !ok) throw new HttpError(401, 'bad_credentials', 'El usuario o la contraseña no son correctos');

  const session = await newSession(env, request, String(row.id), 'password_hash', given);
  await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(row.id, Date.now()), session.statement]);
  await attempt.succeeded();
  return withCookie(json({ user: toAccount(row) }), session.cookie);
}

/** Alta con invitación. Todo en un lote: si el usuario ya existe, la invitación queda sin gastar. */
async function register(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const account = newAccount(body);
  const codeHash = await hashCode(text(body, 'code'));
  const attempt = await startAttempt(env, request);

  const id = crypto.randomUUID();
  const recovery = await newRecovery();
  const session = await newSession(env, request, id, 'recovery_hash', recovery.hash);
  const now = Date.now();

  const [used] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE invites SET used_at = ?1, used_by = ?2
        WHERE code_hash = ?3 AND kind = 'signup' AND used_at IS NULL AND expires_at > ?1`,
    ).bind(now, id, codeHash),
    env.DB.prepare(
      `INSERT INTO users (id, username, name, color, password_hash, recovery_hash, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 FROM invites WHERE code_hash = ?8 AND used_by = ?1`,
    ).bind(id, account.username, account.name, account.color, await hash(account.password), recovery.hash, now, codeHash),
    env.DB.prepare('INSERT INTO muscle_targets (user_id, muscle_id) SELECT u.id, g.id FROM users u, muscle_groups g WHERE u.id = ?').bind(id),
    env.DB.prepare(
      `INSERT INTO settings (user_id, key, value, updated_at)
       SELECT u.id, d.key, d.value, 0 FROM users u,
              (SELECT 'plates' AS key, '[25,20,15,10,5,2.5,1.25]' AS value UNION ALL SELECT 'week_start', '"monday"') d
        WHERE u.id = ?`,
    ).bind(id),
    session.statement,
  ]);
  if (!used!.meta.changes) throw badRequest('La invitación no es válida, ya se ha usado o ha caducado');

  await attempt.succeeded();
  const user: Account = { id, username: account.username, name: account.name, color: account.color, is_admin: false, is_private: false, created_at: now };
  return withCookie(json({ user, recovery_code: recovery.code }, 201), session.cookie);
}

/** El administrador estrena su cuenta con la API_KEY. Solo funciona una vez (ver keyOwner). */
async function claim(request: Request, env: Env): Promise<Response> {
  await keyOwner(request, env);
  const account = newAccount(await readJson(request));
  const recovery = await newRecovery();
  const session = await newSession(env, request, ADMIN_ID, 'recovery_hash', recovery.hash);
  const now = Date.now();

  const [claimed] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET username = ?1, name = ?2, color = ?3, password_hash = ?4, recovery_hash = ?5, created_at = ?6
        WHERE id = ?7 AND password_hash IS NULL`,
    ).bind(account.username, account.name, account.color, await hash(account.password), recovery.hash, now, ADMIN_ID),
    session.statement,
  ]);
  if (!claimed!.meta.changes) throw new HttpError(409, 'already_claimed', 'La cuenta del administrador ya está creada');

  const user: Account = { id: ADMIN_ID, username: account.username, name: account.name, color: account.color, is_admin: true, is_private: false, created_at: now };
  return withCookie(json({ user, recovery_code: recovery.code }, 201), session.cookie);
}

/** Contraseña olvidada: vale el código de recuperación de la cuenta o uno creado por el administrador. */
async function resetPassword(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const username = normalizeUsername(text(body, 'username'));
  const codeHash = await hashCode(text(body, 'code'));
  const passwordHash = await hash(derivedPassword(body, 'password'));
  // Contador aparte del de entrar: quien agota los intentos puede venir aquí sin esperar
  const attempt = await startAttempt(env, request, `reset:${username}`);

  const recovery = await newRecovery();
  const row = await env.DB.prepare('SELECT * FROM users WHERE username = ? AND password_hash IS NOT NULL').bind(username).first<Body>();
  const id = String(row?.id ?? '');
  const session = await newSession(env, request, id, 'recovery_hash', recovery.hash);
  // Las sentencias que siguen a la primera solo actúan si esta ha cambiado la cuenta
  const changed = 'EXISTS (SELECT 1 FROM users WHERE id = ?1 AND recovery_hash = ?2)';

  const [updated] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET password_hash = ?1, recovery_hash = ?2
        WHERE id = ?3 AND (recovery_hash = ?4 OR EXISTS (
          SELECT 1 FROM invites WHERE code_hash = ?4 AND kind = 'reset' AND user_id = ?3 AND used_at IS NULL AND expires_at > ?5))`,
    ).bind(passwordHash, recovery.hash, id, codeHash, Date.now()),
    env.DB.prepare(`UPDATE invites SET used_at = ?3, used_by = ?1 WHERE user_id = ?1 AND used_at IS NULL AND ${changed}`).bind(id, recovery.hash, Date.now()),
    env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1 AND ${changed}`).bind(id, recovery.hash),
    session.statement,
  ]);
  if (!row || !updated!.meta.changes) throw badRequest('El usuario o el código no son correctos, o el código ha caducado');

  await attempt.succeeded();
  return withCookie(json({ user: toAccount(row), recovery_code: recovery.code }), session.cookie);
}

// ---------- Con la sesión abierta ----------

export async function account(request: Request, env: Env, session: Session, segments: string[]): Promise<Response> {
  const { user, sessionId } = session;
  const route = `${request.method} ${segments.slice(0, 2).map((s, i) => (i ? ':id' : s)).join('/')}`;
  const id = segments[1];
  if (segments.length > 2) throw notFound('Ruta desconocida');

  if (route === 'GET me') return json({ user });
  if (route === 'PATCH me') return json({ user: await editProfile(env, user, await readJson(request)) });
  if (route === 'DELETE me') return deleteAccount(env, user, await readJson(request));
  if (route === 'POST logout') {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(sessionId, user.id).run();
    return noContent({ 'Set-Cookie': expiredCookie() });
  }
  if (route === 'GET sessions') return json(await listSessions(env, session));
  if (route === 'DELETE sessions/:id') {
    const { meta } = await env.DB.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(id, user.id).run();
    if (!meta.changes) throw notFound('Esa sesión ya no está abierta');
    return noContent();
  }
  if (route === 'POST password') {
    const body = await readJson(request);
    const next = await hash(derivedPassword(body, 'password'));
    await confirmPassword(request, env, user, body);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(next, user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?').bind(user.id, sessionId),
    ]);
    return noContent();
  }
  if (route === 'POST recovery') {
    await confirmPassword(request, env, user, await readJson(request));
    const recovery = await newRecovery();
    await env.DB.prepare('UPDATE users SET recovery_hash = ? WHERE id = ?').bind(recovery.hash, user.id).run();
    return json({ recovery_code: recovery.code });
  }
  throw notFound('Ruta desconocida');
}

async function editProfile(env: Env, user: Account, body: Body): Promise<Account> {
  const fields = Object.keys(body);
  if (!fields.length || fields.some((f) => !['name', 'color', 'is_private'].includes(f))) throw badRequest('Solo se pueden cambiar el nombre, el color y la privacidad');
  if ('is_private' in body && typeof body.is_private !== 'boolean') throw badRequest('is_private debe ser true o false');
  const next: Account = { ...user, name: 'name' in body ? displayName(body) : user.name, color: 'color' in body ? avatarColor(body) : user.color,
    is_private: 'is_private' in body ? body.is_private === true : user.is_private };
  await env.DB.prepare('UPDATE users SET name = ?, color = ?, is_private = ? WHERE id = ?').bind(next.name, next.color, Number(next.is_private), user.id).run();
  return next;
}

/** Borra de verdad, sin deleted_at: no queda nada en la base. De hijas a padres, en un solo lote. */
async function deleteAccount(env: Env, user: Account, body: Body): Promise<Response> {
  if (normalizeUsername(text(body, 'username')) !== user.username) throw badRequest('Escribe tu usuario para confirmar');
  if (user.is_admin) throw new HttpError(409, 'last_admin', 'El administrador no puede borrar su cuenta: nadie podría invitar ni recuperar cuentas');

  const own = ['sets', 'workout_exercises', 'workouts', 'routine_exercises', 'routines', 'exercise_secondary_muscles', 'exercises', 'muscle_targets', 'settings', 'sessions', 'invites', 'profile_cache'];
  await env.DB.batch([
    ...own.map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(user.id)),
    env.DB.prepare('DELETE FROM login_attempts WHERE key IN (?, ?)').bind(`user:${user.username}`, `reset:${user.username}`),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return noContent({ 'Set-Cookie': expiredCookie() });
}

async function listSessions(env: Env, { user, sessionId }: Session): Promise<SessionInfo[]> {
  const { results } = await env.DB.prepare(
    'SELECT id, device, created_at, last_seen_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC',
  ).bind(user.id, Date.now()).all<Omit<SessionInfo, 'current'>>();
  return results.map((s) => ({ ...s, current: s.id === sessionId }));
}

/** Un móvil prestado y desbloqueado no basta para quedarse con la cuenta. */
async function confirmPassword(request: Request, env: Env, user: Account, body: Body): Promise<void> {
  const given = await hash(derivedPassword(body, 'current'));
  const attempt = await startAttempt(env, request, `user:${user.username}`);
  const stored = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<string>('password_hash');
  if (!stored || !(await sameSecret(given, stored))) throw new HttpError(403, 'bad_credentials', 'La contraseña actual no es correcta');
  await attempt.succeeded();
}

// ---------- Datos de entrada ----------

async function newRecovery(): Promise<{ code: string; hash: string }> {
  const code = newCode();
  return { code, hash: await hashCode(code) };
}

function newAccount(body: Body): { username: string; name: string; color: AvatarColor; password: string } {
  const username = normalizeUsername(text(body, 'username'));
  if (!USERNAME_RULE.test(username)) throw badRequest('El usuario debe tener de 3 a 20 caracteres: letras sin acento, números, punto o guion bajo');
  return { username, name: displayName(body), color: body.color === undefined ? 'yellow' : avatarColor(body), password: derivedPassword(body, 'password') };
}

function displayName(body: Body): string {
  const name = text(body, 'name').trim();
  if (!name || name.length > NAME_MAX) throw badRequest(`El nombre debe tener entre 1 y ${NAME_MAX} caracteres`);
  return name;
}

function avatarColor(body: Body): AvatarColor {
  const color = body.color as AvatarColor;
  if (!AVATAR_COLORS.includes(color)) throw badRequest('Ese color no existe');
  return color;
}

function text(body: Body, field: string): string {
  const value = body[field];
  if (typeof value !== 'string' || value.length > 200) throw badRequest(`Falta ${field} o no es válido`);
  return value;
}

/** Llega ya derivada (shared/account.ts). Si llegase en claro, el móvil tiene un fallo: se rechaza. */
function derivedPassword(body: Body, field: string): string {
  const value = text(body, field);
  if (!/^[0-9a-f]{64}$/.test(value)) throw badRequest(`${field} no tiene el formato esperado`);
  return value;
}
