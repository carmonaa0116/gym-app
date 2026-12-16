import { authenticate, requireSameOrigin, type Session } from './lib/auth';
import { errorResponse, HttpError, json, notFound, type Env } from './lib/http';
import { exerciseProgress, overview } from './routes/analytics';
import { account, publicAuth } from './routes/auth';
import { crud } from './routes/crud';
import { exportData } from './routes/export';
import { group } from './routes/group';
import { invites } from './routes/invites';
import { sync } from './routes/sync';

/**
 * API de la app. Cloudflare sirve el frontend directamente y solo llama aquí
 * para /api/* (ver run_worker_first en wrangler.toml). Al compartir dominio no hace falta CORS.
 */
export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  requireSameOrigin(request);
  const url = new URL(request.url);
  const [prefix, ...segments] = url.pathname.split('/').filter(Boolean);
  if (prefix !== 'api') throw notFound('Ruta desconocida');

  if (segments[0] === 'auth' && segments.length === 2) {
    const response = await publicAuth(request, env, segments[1]);
    if (response) return response;
  }

  const session = await authenticate(request, env);
  // El móvil dice de quién son los datos que tiene abiertos. Solo se compara: nunca decide de quién son las filas
  const expected = request.headers.get('X-Account');
  if (expected && expected !== session.user.id) throw new HttpError(409, 'other_account', 'En este navegador se ha entrado con otra cuenta');
  const response = await privateRoute(request, env, url, segments, session);
  if (session.setCookie && !response.headers.has('Set-Cookie')) response.headers.append('Set-Cookie', session.setCookie);
  return response;
}

/** A partir de aquí hay un usuario identificado: userId sale de su sesión y va a todas las consultas. */
async function privateRoute(request: Request, env: Env, url: URL, segments: string[], session: Session): Promise<Response> {
  const userId = session.user.id;
  const [area, name, id] = segments;
  const is = (method: string, path: string) => request.method === method && segments.join('/') === path;

  if (is('GET', 'health')) return json({ ok: true });
  if (is('POST', 'sync')) return sync(request, env, userId);
  if (is('GET', 'export')) return exportData(env, userId, url);
  if (is('GET', 'analytics/overview')) return overview(env, userId, url);
  if (request.method === 'GET' && area === 'analytics' && name === 'exercises' && id && segments.length === 3) {
    return exerciseProgress(env, userId, url, id);
  }
  if (area === 'auth') return account(request, env, session, segments.slice(1));
  if (area === 'group' && segments.length <= 2) return group(request, env, session.user, name);
  if (area === 'invites' && segments.length <= 2) return invites(request, env, session.user, name);
  return crud(request, env, userId, url, segments);
}
