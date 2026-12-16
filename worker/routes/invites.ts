import { normalizeUsername, type Account, type Invite } from '../../shared/account';
import { requireAdmin } from '../lib/auth';
import { hashCode, newCode } from '../lib/crypto';
import { badRequest, json, notFound, readJson, type Env } from '../lib/http';

const DAY = 86_400_000;
const LIFETIME = { signup: 7 * DAY, reset: DAY };

/** /api/invites — invitaciones de alta y códigos para poner otra contraseña. Solo el administrador. */
export async function invites(request: Request, env: Env, user: Account, id: string | undefined): Promise<Response> {
  requireAdmin(user);
  if (request.method === 'GET' && !id) return json(await pending(env));
  if (request.method === 'POST' && !id) return json(await create(env, await readJson(request)), 201);
  if (request.method === 'DELETE' && id) {
    const { meta } = await env.DB.prepare('DELETE FROM invites WHERE id = ? AND used_at IS NULL').bind(id).run();
    if (!meta.changes) throw notFound('Esa invitación ya no está pendiente');
    return new Response(null, { status: 204 });
  }
  throw notFound('Ruta desconocida');
}

async function pending(env: Env): Promise<Invite[]> {
  const { results } = await env.DB.prepare(
    `SELECT i.id, i.kind, u.username, i.created_at, i.expires_at
       FROM invites i LEFT JOIN users u ON u.id = i.user_id
      WHERE i.used_at IS NULL AND i.expires_at > ? ORDER BY i.created_at DESC`,
  ).bind(Date.now()).all<Invite>();
  return results;
}

/** El código solo se ve aquí, al crearlo: en la base queda su hash. */
async function create(env: Env, body: Record<string, unknown>): Promise<Invite & { code: string }> {
  const { kind } = body;
  if (kind !== 'signup' && kind !== 'reset') throw badRequest('kind debe ser signup o reset');

  let userId: string | null = null;
  let username: string | null = null;
  if (kind === 'reset') {
    username = normalizeUsername(String(body.username ?? ''));
    userId = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first<string>('id');
    if (!userId) throw notFound('No hay nadie con ese usuario');
  }

  const code = newCode();
  const now = Date.now();
  const invite: Invite = { id: crypto.randomUUID(), kind, username, created_at: now, expires_at: now + LIFETIME[kind] };
  await env.DB.prepare('INSERT INTO invites (code_hash, id, kind, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await hashCode(code), invite.id, kind, userId, now, invite.expires_at).run();
  return { ...invite, code };
}
