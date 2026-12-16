import type { Account } from '../../shared/account';
import { hash, newToken, sameSecret } from './crypto';
import { HttpError, type Env } from './http';

const DAY = 86_400_000;
const YEAR_SEC = 365 * 86_400;
/** El prefijo __Host- obliga al navegador a exigir HTTPS y este dominio exacto */
const COOKIE = '__Host-gym';

export const ADMIN_ID = 'admin';

export interface Session {
  user: Account;
  /** null = acceso con la API_KEY, antes de crear la cuenta del administrador */
  sessionId: string | null;
  /** Cookie renovada, si toca */
  setCookie?: string;
}

const ACCOUNT_COLUMNS = 'u.id, u.username, u.name, u.color, u.is_admin, u.is_private, u.created_at';

export const toAccount = (row: Record<string, any>): Account => ({
  id: row.id, username: row.username, name: row.name, color: row.color, is_admin: row.is_admin === 1, is_private: row.is_private === 1, created_at: row.created_at,
});

const unauthorized = () => new HttpError(401, 'unauthorized', 'Tienes que entrar en tu cuenta');

/** Quién hace la petición. De aquí, y solo de aquí, sale el user_id de todas las consultas. */
export async function authenticate(request: Request, env: Env): Promise<Session> {
  const token = readCookie(request);
  if (!token) return { user: await keyOwner(request, env), sessionId: null };

  const now = Date.now();
  const tokenHash = await hash(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.last_seen_at, ${ACCOUNT_COLUMNS}
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?1 AND s.expires_at > ?2`,
  ).bind(tokenHash, now).first<Record<string, any>>();
  if (!row) throw unauthorized();

  const session: Session = { user: toAccount(row), sessionId: row.session_id };
  // Una escritura al día como mucho: el plan gratuito limita las filas escritas
  if (row.last_seen_at < now - DAY) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE token_hash = ?3')
      .bind(now, now + YEAR_SEC * 1000, tokenHash).run();
    session.setCookie = cookie(token, YEAR_SEC);
  }
  return session;
}

/**
 * Acceso con X-API-KEY. Solo existe mientras el administrador no ha creado su cuenta: así su
 * móvil sigue sincronizando hasta ese momento, y después la clave no sirve para nada.
 */
export async function keyOwner(request: Request, env: Env): Promise<Account> {
  const row = await env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.id = ?1 AND u.password_hash IS NULL`)
    .bind(ADMIN_ID).first<Record<string, any>>();
  if (!row) throw unauthorized();
  // Sin secreto configurado se cierra todo: nunca queda la API abierta por un despiste
  if (!env.API_KEY) throw new HttpError(500, 'not_configured', 'Falta el secreto API_KEY en el Worker');
  if (!(await sameSecret(request.headers.get('X-API-KEY') ?? '', env.API_KEY))) {
    throw new HttpError(401, 'unauthorized', 'Clave incorrecta');
  }
  return toAccount(row);
}

export interface NewSession {
  cookie: string;
  /** Se crea solo si la cuenta tiene justo ese valor en esa columna: si algo falló antes en el lote, no hay sesión. */
  statement: D1PreparedStatement;
}

export async function newSession(
  env: Env, request: Request, userId: string, proof: 'password_hash' | 'recovery_hash', value: string,
): Promise<NewSession> {
  const token = newToken();
  const now = Date.now();
  return {
    cookie: cookie(token, YEAR_SEC),
    statement: env.DB.prepare(
      `INSERT INTO sessions (token_hash, id, user_id, device, created_at, last_seen_at, expires_at)
       SELECT ?1, ?2, id, ?3, ?4, ?4, ?5 FROM users WHERE id = ?6 AND ${proof} = ?7`,
    ).bind(await hash(token), crypto.randomUUID(), device(request), now, now + YEAR_SEC * 1000, userId, value),
  };
}

export const expiredCookie = () => cookie('', 0);

const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

function readCookie(request: Request): string | undefined {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE) return value;
  }
  return undefined;
}

function device(request: Request): string {
  const agent = request.headers.get('User-Agent') ?? '';
  const known = [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['Windows', 'Windows'], ['Macintosh', 'Mac'], ['Linux', 'Linux']] as const;
  return known.find(([mark]) => agent.includes(mark))?.[1] ?? 'Otro dispositivo';
}

/** Otra web no puede hacer que tu navegador cambie tus datos. Sin estas cabeceras no hay navegador de por medio. */
export function requireSameOrigin(request: Request): void {
  if (request.method === 'GET' || request.method === 'HEAD') return;
  const site = request.headers.get('Sec-Fetch-Site');
  const origin = request.headers.get('Origin');
  const allowed = site ? site === 'same-origin' || site === 'none' : !origin || origin === new URL(request.url).origin;
  if (!allowed) throw new HttpError(403, 'cross_site', 'Petición desde otra web');
}

export function requireAdmin(user: Account): void {
  if (!user.is_admin) throw new HttpError(403, 'forbidden', 'Solo puede hacerlo el administrador');
}
