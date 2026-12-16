/** Peticiones de cuenta. Los datos de entreno van por sync.ts. */
import { identity } from './access';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
export const isOffline = (error: unknown) => error instanceof ApiError && error.status === 0;

export async function request<T = void>(method: string, path: string, body?: unknown, headers: Record<string, string> | null = identity()): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError(0, 'offline', 'Sin conexión. Inténtalo cuando tengas red');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null) as { error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? 'Algo ha fallado en el servidor. Prueba otra vez');
  return data as T;
}
