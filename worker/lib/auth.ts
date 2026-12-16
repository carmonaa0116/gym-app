import { HttpError, type Env } from './http';

const sha256 = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));

/** Exige la cabecera X-API-KEY. Compara en tiempo constante. */
export async function requireKey(request: Request, env: Env): Promise<void> {
  // Sin secreto configurado se cierra todo: nunca queda la API abierta por un despiste
  if (!env.API_KEY) throw new HttpError(500, 'not_configured', 'Falta el secreto API_KEY en el Worker');

  const [given, expected] = await Promise.all([sha256(request.headers.get('X-API-KEY') ?? ''), sha256(env.API_KEY)]);
  if (!crypto.subtle.timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'unauthorized', 'Clave incorrecta');
  }
}
