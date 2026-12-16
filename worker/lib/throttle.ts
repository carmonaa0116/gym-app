import { hash } from './crypto';
import { HttpError, type Env } from './http';

const MINUTE = 60_000;
const DAY = 86_400_000;
const USER_LIMIT = 5;
const IP_LIMIT = 20;

export interface Attempt {
  /** El intento era bueno: no cuenta como fallo. */
  succeeded(): Promise<void>;
}

/**
 * Apunta un intento y lo rechaza con 429 si toca esperar: 1 min al llegar al límite y el
 * doble con cada fallo más, hasta 1 hora. Se cuenta como fallo ANTES de comprobar nada, para
 * que lanzar muchos a la vez no sirva de atajo. Un día sin fallos pone el contador a cero.
 */
export async function startAttempt(env: Env, request: Request, subject?: string): Promise<Attempt> {
  const ipKey = `ip:${await hash(network(request))}`;
  const limits: [key: string, limit: number][] = [[ipKey, IP_LIMIT]];
  if (subject) limits.push([subject, USER_LIMIT]);
  const now = Date.now();

  const results = await env.DB.batch<{ key: string; blocked_until: number }>([
    ...limits.map(([key, limit]) => env.DB.prepare(
      `INSERT INTO login_attempts (key, failures, updated_at) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN updated_at < ?2 - ${DAY} THEN 1 ELSE failures + 1 END,
         blocked_until = CASE WHEN updated_at >= ?2 - ${DAY} AND failures + 1 >= ?3
                              THEN ?2 + MIN(${MINUTE} << MIN(failures + 1 - ?3, 6), ${60 * MINUTE}) ELSE 0 END,
         updated_at = ?2
       WHERE blocked_until <= ?2
       RETURNING key`,
    ).bind(key, now, limit)),
    env.DB.prepare('SELECT key, blocked_until FROM login_attempts WHERE key IN (?1, ?2)').bind(ipKey, subject ?? ''),
  ]);

  const refused = limits.filter((_, i) => !results[i]!.results.length).map(([key]) => key);
  if (refused.length) {
    const until = Math.max(...results.at(-1)!.results.filter((r) => refused.includes(r.key)).map((r) => r.blocked_until));
    const seconds = Math.ceil((until - now) / 1000);
    const wait = seconds < 90 ? 'un minuto' : `${Math.ceil(seconds / 60)} minutos`;
    throw new HttpError(429, 'too_many_attempts', `Demasiados intentos. Prueba otra vez en ${wait}`, { 'Retry-After': String(seconds) });
  }

  return {
    async succeeded() {
      await env.DB.batch([
        env.DB.prepare('UPDATE login_attempts SET failures = failures - 1, blocked_until = 0 WHERE key = ?').bind(ipKey),
        env.DB.prepare(`DELETE FROM login_attempts WHERE key = ? OR updated_at < ${now - DAY}`).bind(subject ?? ''),
      ]);
    },
  };
}

/** En IPv6 cada casa recibe un bloque /64 entero: se cuenta por bloque. */
function network(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}
