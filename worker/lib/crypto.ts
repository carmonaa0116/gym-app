const bytes = (text: string) => new TextEncoder().encode(text);
const sha256 = (text: string) => crypto.subtle.digest('SHA-256', bytes(text));
const toHex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const hash = async (text: string) => toHex(await sha256(text));

/** Compara en tiempo constante, sin revelar por el reloj cuánto se parecen. */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/** 256 bits aleatorios en 43 caracteres aptos para una cookie. */
export function newToken(): string {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...raw)).replaceAll('+', '-').replaceAll('/', '_').replace('=', '');
}

// Sin I, L, O ni U: no se confunden al copiarlas a mano
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Código de 80 bits para personas: 'K7QF-2M9X-…' */
export function newCode(): string {
  const raw = crypto.getRandomValues(new Uint8Array(16));
  return [...raw].map((b) => ALPHABET[b % 32]).join('').replace(/.{4}(?=.)/g, '$&-');
}

/** Hash de un código escrito por una persona: da igual mayúsculas, guiones, espacios y O/0, I/L/1. */
export const hashCode = (typed: string) =>
  hash(typed.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1'));
