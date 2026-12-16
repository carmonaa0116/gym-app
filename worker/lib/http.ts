const MAX_BODY_BYTES = 1_000_000;

export interface Env {
  DB: D1Database;
  /** Secreto. Solo hace falta hasta que el administrador crea su cuenta; después se borra. */
  API_KEY?: string;
  TIMEZONE: string;
}

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly headers: Record<string, string> = {}) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, 'bad_request', message);
export const notFound = (message = 'No existe') => new HttpError(404, 'not_found', message);

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** Lee el cuerpo como objeto JSON, con límite de tamaño. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'too_large', 'El envío supera 1 MB: divídelo en lotes más pequeños');
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw badRequest('El cuerpo no es JSON válido');
  }
  if (!isObject(body)) throw badRequest('El cuerpo debe ser un objeto JSON');
  return body;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Convierte cualquier error en una respuesta JSON, sin filtrar detalles internos. */
export function errorResponse(error: unknown): Response {
  const e = error instanceof HttpError ? error : fromDatabase(error);
  const response = json({ error: { code: e.code, message: e.message } }, e.status);
  for (const [name, value] of Object.entries(e.headers)) response.headers.set(name, value);
  return response;
}

function fromDatabase(error: unknown): HttpError {
  const message = error instanceof Error ? error.message : String(error);

  if (/FOREIGN KEY constraint failed/i.test(message)) {
    return new HttpError(422, 'invalid_data', 'Una fila apunta a otra que no existe');
  }
  if (/UNIQUE constraint failed: users\.username/i.test(message)) {
    return new HttpError(409, 'username_taken', 'Ese usuario ya está cogido');
  }
  const constraint = /(?:CHECK|NOT NULL|UNIQUE) constraint failed: .*?(?=: SQLITE|$)|cannot store .*?(?=: SQLITE|$)/i.exec(message);
  if (constraint) return new HttpError(422, 'invalid_data', `Dato no válido: ${constraint[0]}`);

  if (/free tier|daily row (read|write) limit/i.test(message)) {
    return new HttpError(503, 'quota', 'Límite gratuito diario de D1 alcanzado. Se restablece a medianoche UTC');
  }
  console.error(error);
  return new HttpError(500, 'internal', 'Error interno');
}
