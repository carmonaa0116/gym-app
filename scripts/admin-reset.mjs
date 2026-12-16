/**
 * Código para poner otra contraseña a la cuenta del administrador cuando no queda otra vía.
 *
 *   npm run admin:reset               en producción (pide tu sesión de Cloudflare)
 *   npm run admin:reset -- --local    en la base local
 *
 * Solo funciona desde un PC con acceso a tu cuenta de Cloudflare: la app no tiene esta puerta.
 */
import { execSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const where = process.argv.includes('--local') ? '--local' : '--remote';
const extra = process.argv.slice(2).filter((a) => a !== '--local').join(' ');
const FILE = '.wrangler/admin-reset.sql';
const d1 = (args) => execSync(`npx wrangler d1 execute gym-db ${where} ${extra} --yes ${args}`, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });

const found = JSON.parse(d1(`--json --command "SELECT username FROM users WHERE id = 'admin' AND password_hash IS NOT NULL"`));
const username = found[0]?.results?.[0]?.username;
if (!username) {
  console.error('La cuenta del administrador aún no está creada: ábrela desde la app con tu API_KEY.');
  process.exit(1);
}

// Mismo formato que worker/lib/crypto.ts
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const plain = [...randomBytes(16)].map((b) => ALPHABET[b % 32]).join('');
const now = Date.now();

mkdirSync('.wrangler', { recursive: true });
try {
  writeFileSync(FILE, `INSERT INTO invites (code_hash, id, kind, user_id, created_at, expires_at)
    VALUES ('${createHash('sha256').update(plain).digest('hex')}', '${randomUUID()}', 'reset', 'admin', ${now}, ${now + 86_400_000});`);
  d1(`--file=${FILE}`);
} finally {
  rmSync(FILE, { force: true });
}

console.log(`\nUsuario: ${username}\nCódigo:  ${plain.replace(/.{4}(?=.)/g, '$&-')}\n`);
console.log('En la app: "¿Has olvidado la contraseña?". Sirve una vez y caduca en 24 horas.');
