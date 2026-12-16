/**
 * Arranca el Worker real (wrangler dev) con una base de datos vacía y temporal.
 * Las pruebas hablan con él igual que lo hará el móvil.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const E2E_KEY = 'clave-e2e';
const PORT = 8799;

let child: ChildProcess | undefined;
let dir = '';

async function waitFor(url: string, headers: Record<string, string>, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url, { headers })).ok) return;
    } catch { /* aún arrancando */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('wrangler dev no arrancó a tiempo');
}

export async function setup() {
  mkdirSync('dist', { recursive: true });
  dir = mkdtempSync(join(tmpdir(), 'gym-e2e-'));
  const persist = ['--persist-to', dir];

  const init = spawnSync('npx', ['wrangler', 'd1', 'execute', 'gym-db', '--local', ...persist, '--file=db/schema.sql'], { encoding: 'utf8' });
  if (init.status !== 0) throw new Error('No se pudo crear la base de datos de prueba:\n' + init.stdout + init.stderr);

  child = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), ...persist, '--var', `API_KEY:${E2E_KEY}`], { stdio: 'ignore', detached: true });
  const base = `http://localhost:${PORT}`;
  await waitFor(`${base}/api/health`, { 'X-API-KEY': E2E_KEY }, 90_000);

  process.env.E2E_BASE_URL = base;
  process.env.E2E_KEY = E2E_KEY;
}

export function teardown() {
  // el proceso va en su propio grupo: se cierra entero (npx + wrangler + workerd)
  if (child?.pid) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* ya cerrado */ }
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
}
