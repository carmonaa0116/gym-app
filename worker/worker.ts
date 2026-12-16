import { requireKey } from './lib/auth';
import { errorResponse, json, notFound, type Env } from './lib/http';
import { exerciseProgress, overview } from './routes/analytics';
import { crud } from './routes/crud';
import { exportData } from './routes/export';
import { sync } from './routes/sync';

/**
 * API de la app. Cloudflare sirve el frontend directamente y solo llama aquí
 * para /api/* (ver run_worker_first en wrangler.toml). Al compartir dominio no hace falta CORS.
 */
export default {
  async fetch(request, env): Promise<Response> {
    try {
      await requireKey(request, env);
      return await route(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const [prefix, ...segments] = url.pathname.split('/').filter(Boolean);
  if (prefix !== 'api') throw notFound('Ruta desconocida');

  const [area, name, id] = segments;
  const is = (method: string, path: string) => request.method === method && segments.join('/') === path;

  if (is('GET', 'health')) return json({ ok: true });
  if (is('POST', 'sync')) return sync(request, env);
  if (is('GET', 'export')) return exportData(env, url);
  if (is('GET', 'analytics/overview')) return overview(env, url);
  if (request.method === 'GET' && area === 'analytics' && name === 'exercises' && id && segments.length === 3) {
    return exerciseProgress(env, url, id);
  }
  return crud(request, env, url, segments);
}
