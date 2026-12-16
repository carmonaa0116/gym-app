/** Las pruebas web hablan con el Worker con la sesión del administrador, como hará el móvil. */
import { derivePassword } from '../shared/account';
import { E2E_KEY } from './global-setup';

export async function setup() {
  const res = await fetch(`${process.env.E2E_BASE_URL}/api/auth/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': E2E_KEY },
    body: JSON.stringify({ username: 'jefe', name: 'Jefe', password: await derivePassword('jefe', 'contraseña larga') }),
  });
  if (!res.ok) throw new Error(`No se pudo crear la cuenta de prueba: ${await res.text()}`);
  process.env.E2E_COOKIE = res.headers.get('Set-Cookie')!.split(';')[0];
}
