/** Reglas de la cuenta, comunes al móvil, al Worker y a las pruebas. */

export const USERNAME_RULE = /^[a-z0-9_.]{3,20}$/;
export const PASSWORD_MIN = 10;
export const NAME_MAX = 40;
export const AVATAR_COLORS = ['yellow', 'blue', 'red', 'green'] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

export const normalizeUsername = (text: string) => text.trim().toLowerCase();

export interface Account {
  id: string;
  username: string;
  name: string;
  color: AvatarColor;
  is_admin: boolean;
  is_private: boolean;
}

export interface SessionInfo {
  id: string;
  device: string;
  created_at: number;
  last_seen_at: number;
  current: boolean;
}

export interface Invite {
  id: string;
  kind: 'signup' | 'reset';
  /** Solo en 'reset': de quién es la cuenta */
  username: string | null;
  created_at: number;
  expires_at: number;
}

const PBKDF2_ITERATIONS = 600_000;

/**
 * Lo que viaja al servidor en lugar de la contraseña. El cálculo lento se hace aquí, en el
 * móvil, porque el plan gratuito del Worker solo da 10 ms de CPU. El servidor guarda el
 * hash de este valor, así que una copia de la base no sirve para entrar.
 * La sal depende del usuario: por eso el nombre de usuario no se puede cambiar.
 */
export async function derivePassword(username: string, password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const salt = text.encode(`gym-app:${normalizeUsername(username)}`);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
