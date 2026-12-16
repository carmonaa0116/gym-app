import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { derivePassword } from '../shared/account';
import worker from '../worker/worker';
import { api, call, claimAdmin, derived, KEY, resetDb, signUp, type TestUser } from './helpers';

const DAY = 86_400_000;
const PASS = 'contraseña larga';
const count = async (sql: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n ${sql}`).first<number>('n'))!;
const login = async (username: string, password = PASS) => call('POST', '/api/auth/login', { username, password: await derived(username, password) });
const invite = async (admin: TestUser, body: unknown = { kind: 'signup' }) => (await admin.api('POST', '/api/invites', body)).data;
const register = async (code: string, username: string, extra = {}) =>
  call('POST', '/api/auth/register', { code, username, name: username, password: await derived(username, PASS), ...extra });
const reset = async (username: string, code: string, password = 'otra contraseña') =>
  call('POST', '/api/auth/reset', { username, code, password: await derived(username, password) });

beforeEach(resetDb);
afterEach(() => { vi.useRealTimers(); });

const later = (ms: number) => vi.useFakeTimers({ now: Date.now() + ms, toFake: ['Date'] });

describe('cuenta del administrador', () => {
  test('se crea con la API_KEY y conserva los datos que ya había', async () => {
    await api('POST', '/api/exercises', { name: 'Remo', primary_muscle: 'back' });
    const admin = await claimAdmin();
    const me = await admin.api('GET', '/api/auth/me');
    expect(me.data.user).toEqual({ created_at: expect.any(Number), id: 'admin', username: 'alejandro', name: 'Alejandro', color: 'yellow', is_admin: true, is_private: false });
    expect((await admin.api('GET', '/api/exercises')).data.map((e: any) => e.name)).toEqual(['Remo']);
  });

  test('solo se puede crear una vez, y entonces la API_KEY deja de servir para todo', async () => {
    expect((await api('GET', '/api/health')).status).toBe(200);
    await claimAdmin();
    expect((await api('GET', '/api/health')).status).toBe(401);
    expect((await api('POST', '/api/sync', { cursor: {} })).status).toBe(401);
    const again = await call('POST', '/api/auth/claim', { username: 'intruso', name: 'X', password: await derived('intruso', PASS) }, { 'X-API-KEY': KEY });
    expect(again.status).toBe(401);
    expect(await env.DB.prepare("SELECT username FROM users WHERE id = 'admin'").first('username')).toBe('alejandro');
  });

  test('sin la API_KEY correcta no se puede crear', async () => {
    const body = { username: 'intruso', name: 'X', password: await derived('intruso', PASS) };
    expect((await call('POST', '/api/auth/claim', body)).status).toBe(401);
    expect((await call('POST', '/api/auth/claim', body, { 'X-API-KEY': 'otra' })).status).toBe(401);
  });

  test('una vez creada, se puede borrar el secreto API_KEY sin que nada falle', async () => {
    const admin = await claimAdmin();
    const visit = (headers = {}) => worker.fetch(new Request('https://gym.test/api/health', { headers }) as any, { ...env, API_KEY: undefined });
    expect((await visit()).status).toBe(401);
    expect((await visit({ 'X-API-KEY': '' })).status).toBe(401);
    expect((await visit({ Cookie: admin.cookie })).status).toBe(200);
  });

  test('nadie puede entrar en la cuenta mientras está sin crear', async () => {
    expect((await login('admin')).status).toBe(401);
    expect((await reset('admin', 'AAAA-AAAA-AAAA-AAAA')).status).toBe(400);
  });
});

describe('registro con invitación', () => {
  let admin: TestUser;
  beforeEach(async () => { admin = await claimAdmin(); });

  test('crea la cuenta con su sesión, sus ajustes y sus umbrales', async () => {
    const ana = await signUp(admin, 'ana');
    expect((await ana.api('GET', '/api/auth/me')).data.user).toMatchObject({ username: 'ana', is_admin: false });
    expect(ana.recovery).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    const { data } = await ana.api('POST', '/api/sync', { cursor: {}, changes: {} });
    expect(data.changes.muscle_groups).toHaveLength(10);
    expect(data.changes.settings).toHaveLength(2);
  });

  test('una invitación solo sirve una vez', async () => {
    const { code } = await invite(admin);
    expect((await register(code, 'ana')).status).toBe(201);
    expect((await register(code, 'berto')).status).toBe(400);
    expect(await count('FROM users')).toBe(2);
  });

  test('dos personas con la misma invitación a la vez: solo entra una', async () => {
    const { code } = await invite(admin);
    const results = await Promise.all(['ana', 'berto', 'carla'].map((u) => register(code, u)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400]);
    expect(await count('FROM users')).toBe(2);
    expect(await count("FROM settings WHERE user_id <> 'admin'")).toBe(2);
  });

  test('caduca a los 7 días', async () => {
    const a = await invite(admin);
    expect(a.expires_at - a.created_at).toBe(7 * DAY);
    later(7 * DAY + 1000);
    expect((await register(a.code, 'ana')).status).toBe(400);
  });

  test('un usuario ya cogido da 409 y no gasta la invitación', async () => {
    const { code } = await invite(admin);
    expect((await register(code, 'Alejandro')).status).toBe(409);
    expect((await register(code, 'ana')).status).toBe(201);
  });

  test('el código vale en minúsculas, sin guiones y con las letras que se confunden', async () => {
    const { code } = await invite(admin);
    const messy = ` ${code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l')} `;
    expect((await register(messy, 'ana')).status).toBe(201);
  });

  test('rechaza datos no válidos sin gastar la invitación', async () => {
    const { code } = await invite(admin);
    for (const username of ['ab', 'a'.repeat(21), 'con espacio', 'ñandú', '<b>']) expect((await register(code, username)).status, username).toBe(400);
    expect((await register(code, 'ana', { name: '  ' })).status).toBe(400);
    expect((await register(code, 'ana', { name: 'x'.repeat(41) })).status).toBe(400);
    expect((await register(code, 'ana', { password: 'en claro' })).status).toBe(400);
    expect((await register(code, 'ana')).status).toBe(201);
  });

  test('un código de recuperación no sirve para registrarse, ni pedir ser administrador', async () => {
    expect((await register(admin.recovery, 'ana')).status).toBe(400);
    const { code } = await invite(admin);
    const r = await register(code, 'ana', { is_admin: true, id: 'admin' });
    expect(r.data.user).toMatchObject({ is_admin: false });
    expect(r.data.user.id).not.toBe('admin');
  });
});

describe('entrar', () => {
  beforeEach(async () => { await claimAdmin(); });

  test('con usuario y contraseña, sin importar mayúsculas ni espacios en el usuario', async () => {
    const r = await login(' Alejandro ');
    expect(r.status).toBe(200);
    expect((await call('GET', '/api/auth/me', undefined, { Cookie: r.cookie })).data.user.username).toBe('alejandro');
  });

  test('da el mismo error si falla el usuario o la contraseña', async () => {
    const [a, b] = [await login('alejandro', 'incorrecta'), await login('nadie')];
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.data).toEqual(b.data);
    expect(a.setCookie).toBeNull();
  });

  test('la cookie no es legible desde JavaScript, solo viaja por HTTPS y dura un año', async () => {
    const { setCookie } = await login('alejandro');
    expect(setCookie).toMatch(/^__Host-gym=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000$/);
  });

  test('en la base no queda ni la contraseña, ni el token, ni los códigos', async () => {
    const r = await login('alejandro');
    const dump = JSON.stringify((await env.DB.batch(['users', 'sessions', 'invites'].map((t) => env.DB.prepare(`SELECT * FROM ${t}`)))).map((x) => x.results));
    expect(dump).not.toContain(r.cookie.split('=')[1]);
    expect(dump).not.toContain(await derived('alejandro', PASS));
  });

  test('tras 5 fallos hay que esperar, cada vez más, aunque la contraseña sea buena', async () => {
    for (let i = 0; i < 5; i++) expect((await login('alejandro', 'mala')).status).toBe(401);
    const blocked = await login('alejandro');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(50);
    later(61_000);
    expect((await login('alejandro', 'mala')).status).toBe(401);
    const second = await login('alejandro');
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('Retry-After'))).toBeGreaterThan(110);
    later(3 * 60_000);
    expect((await login('alejandro')).status).toBe(200);
    expect(await count("FROM login_attempts WHERE key LIKE 'user:%'")).toBe(0);
  });

  test('lanzar muchos intentos a la vez no esquiva el límite', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => login('alejandro', 'mala')));
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
  });

  test('probar muchos usuarios distintos desde el mismo sitio también se frena', async () => {
    const results = [];
    for (let i = 0; i < 25; i++) results.push((await login(`usuario${i}`)).status);
    expect(results.filter((s) => s === 401)).toHaveLength(20);
  });

  test('el bloqueo no afecta a quien ya está dentro', async () => {
    const { cookie } = await login('alejandro');
    for (let i = 0; i < 6; i++) await login('alejandro', 'mala');
    expect((await call('GET', '/api/auth/me', undefined, { Cookie: cookie })).status).toBe(200);
  });
});

describe('sesión', () => {
  let admin: TestUser;
  beforeEach(async () => { admin = await claimAdmin(); });

  test('sin cookie, con una inventada o con el hash guardado, 401', async () => {
    const hash = await env.DB.prepare('SELECT token_hash FROM sessions').first('token_hash');
    for (const Cookie of ['', '__Host-gym=', '__Host-gym=inventada', `__Host-gym=${hash}`]) {
      expect((await call('GET', '/api/routines', undefined, { Cookie })).status, Cookie).toBe(401);
    }
  });

  test('se renueva con el uso, como mucho una vez al día', async () => {
    expect((await admin.api('GET', '/api/auth/me')).setCookie).toBeNull();
    later(2 * DAY);
    expect((await admin.api('GET', '/api/auth/me')).setCookie).toContain('Max-Age=31536000');
    expect((await admin.api('GET', '/api/auth/me')).setCookie).toBeNull();
    later(364 * DAY);
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(200);
  });

  test('caduca tras un año sin usarla', async () => {
    later(366 * DAY);
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(401);
  });

  test('salir cierra solo esa sesión', async () => {
    const other = await login('alejandro');
    const out = await admin.api('POST', '/api/auth/logout');
    expect(out.status).toBe(204);
    expect(out.setCookie).toContain('Max-Age=0');
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(401);
    expect((await call('GET', '/api/auth/me', undefined, { Cookie: other.cookie })).status).toBe(200);
  });

  test('lista las sesiones sin enseñar el token y cierra la elegida', async () => {
    const phone = await call('POST', '/api/auth/login', { username: 'alejandro', password: await derived('alejandro', PASS) },
      { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' });
    const { data } = await admin.api('GET', '/api/auth/sessions');
    expect(data).toHaveLength(2);
    expect(data.filter((s: any) => s.current)).toHaveLength(1);
    expect(Object.keys(data[0]).sort()).toEqual(['created_at', 'current', 'device', 'id', 'last_seen_at']);
    const target = data.find((s: any) => s.device === 'iPhone');
    expect((await admin.api('DELETE', `/api/auth/sessions/${target.id}`)).status).toBe(204);
    expect((await call('GET', '/api/auth/me', undefined, { Cookie: phone.cookie })).status).toBe(401);
  });

  test('nadie ve ni cierra las sesiones de otro', async () => {
    const ana = await signUp(admin, 'ana');
    const [mine] = (await admin.api('GET', '/api/auth/sessions')).data;
    expect((await ana.api('GET', '/api/auth/sessions')).data).toHaveLength(1);
    expect((await ana.api('DELETE', `/api/auth/sessions/${mine.id}`)).status).toBe(404);
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(200);
  });

  test('una petición que cambia datos desde otra web se rechaza', async () => {
    const send = (headers: Record<string, string>) => call('POST', '/api/auth/logout', undefined, { Cookie: admin.cookie, ...headers });
    expect((await send({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await send({ 'Sec-Fetch-Site': 'same-site' })).status).toBe(403);
    expect((await send({ Origin: 'https://mala.example' })).status).toBe(403);
    expect((await send({ Origin: 'null' })).status).toBe(403);
    expect((await send({ Origin: 'https://gym.test' })).status).toBe(204);
  });
});

describe('contraseña olvidada', () => {
  let admin: TestUser;
  let ana: TestUser;
  beforeEach(async () => { admin = await claimAdmin(); ana = await signUp(admin, 'ana'); });

  test('con el código de recuperación se pone otra, sin ayuda de nadie', async () => {
    const r = await reset('ana', ana.recovery);
    expect(r.status).toBe(200);
    expect(r.data.recovery_code).not.toBe(ana.recovery);
    expect((await call('GET', '/api/auth/me', undefined, { Cookie: r.cookie })).data.user.username).toBe('ana');
    expect((await login('ana', 'otra contraseña')).status).toBe(200);
    expect((await login('ana')).status).toBe(401);
  });

  test('cierra las demás sesiones y conserva los datos', async () => {
    await ana.api('POST', '/api/exercises', { name: 'Remo', primary_muscle: 'back' });
    const r = await reset('ana', ana.recovery);
    expect((await ana.api('GET', '/api/auth/me')).status).toBe(401);
    expect((await call('GET', '/api/exercises', undefined, { Cookie: r.cookie })).data).toHaveLength(1);
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(200);
  });

  test('el código de recuperación usado ya no sirve; el nuevo, sí', async () => {
    const { data } = await reset('ana', ana.recovery);
    expect((await reset('ana', ana.recovery)).status).toBe(400);
    expect((await reset('ana', data.recovery_code)).status).toBe(200);
  });

  test('el código de uno no sirve para la cuenta de otro', async () => {
    expect((await reset('alejandro', ana.recovery)).status).toBe(400);
    const { code } = await invite(admin, { kind: 'reset', username: 'ana' });
    expect((await reset('alejandro', code)).status).toBe(400);
    expect((await reset('ana', code)).status).toBe(200);
  });

  test('el código del administrador dura 24 horas y sirve una vez', async () => {
    const a = await invite(admin, { kind: 'reset', username: 'ana' });
    expect(a.expires_at - a.created_at).toBe(DAY);
    expect((await reset('ana', a.code)).status).toBe(200);
    expect((await reset('ana', a.code)).status).toBe(400);
    const b = await invite(admin, { kind: 'reset', username: 'ana' });
    later(DAY + 1000);
    expect((await reset('ana', b.code)).status).toBe(400);
  });

  test('cambiar la contraseña anula los códigos que el administrador hubiera creado antes', async () => {
    const { code } = await invite(admin, { kind: 'reset', username: 'ana' });
    await reset('ana', ana.recovery);
    expect((await reset('ana', code)).status).toBe(400);
  });

  test('probar códigos también se frena', async () => {
    for (let i = 0; i < 5; i++) expect((await reset('ana', 'AAAA-AAAA-AAAA-AAAA')).status).toBe(400);
    expect((await reset('ana', ana.recovery)).status).toBe(429);
  });

  test('una invitación de alta no sirve para cambiar una contraseña', async () => {
    const { code } = await invite(admin);
    expect((await reset('ana', code)).status).toBe(400);
  });
});

describe('cambiar la contraseña desde Ajustes', () => {
  let admin: TestUser;
  beforeEach(async () => { admin = await claimAdmin(); });

  test('pide la actual, cierra las demás sesiones y mantiene esta', async () => {
    const other = await login('alejandro');
    const password = await derived('alejandro', 'nueva contraseña');
    expect((await admin.api('POST', '/api/auth/password', { current: await derived('alejandro', 'mala'), password })).status).toBe(403);
    expect((await admin.api('POST', '/api/auth/password', { current: await derived('alejandro', PASS), password })).status).toBe(204);
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(200);
    expect((await call('GET', '/api/auth/me', undefined, { Cookie: other.cookie })).status).toBe(401);
    expect((await login('alejandro', 'nueva contraseña')).status).toBe(200);
  });

  test('se puede pedir otro código de recuperación con la contraseña actual', async () => {
    expect((await admin.api('POST', '/api/auth/recovery', { current: await derived('alejandro', 'mala') })).status).toBe(403);
    const { data } = await admin.api('POST', '/api/auth/recovery', { current: await derived('alejandro', PASS) });
    expect((await reset('alejandro', admin.recovery)).status).toBe(400);
    expect((await reset('alejandro', data.recovery_code)).status).toBe(200);
  });
});

describe('invitaciones', () => {
  let admin: TestUser;
  beforeEach(async () => { admin = await claimAdmin(); });

  test('solo las maneja el administrador', async () => {
    const ana = await signUp(admin, 'ana');
    const { id } = await invite(admin);
    expect((await ana.api('GET', '/api/invites')).status).toBe(403);
    expect((await ana.api('POST', '/api/invites', { kind: 'signup' })).status).toBe(403);
    expect((await ana.api('POST', '/api/invites', { kind: 'reset', username: 'alejandro' })).status).toBe(403);
    expect((await ana.api('DELETE', `/api/invites/${id}`)).status).toBe(403);
    expect((await call('POST', '/api/invites', { kind: 'signup' })).status).toBe(401);
  });

  test('la lista enseña las pendientes, sin el código', async () => {
    const used = await invite(admin);
    await register(used.code, 'ana');
    await invite(admin);
    await invite(admin, { kind: 'reset', username: 'ana' });
    const { data } = await admin.api('GET', '/api/invites');
    expect(data.map((i: any) => [i.kind, i.username]).sort()).toEqual([['reset', 'ana'], ['signup', null]]);
    expect(Object.keys(data[0]).sort()).toEqual(['created_at', 'expires_at', 'id', 'kind', 'username']);
  });

  test('anulada deja de servir', async () => {
    const { id, code } = await invite(admin);
    expect((await admin.api('DELETE', `/api/invites/${id}`)).status).toBe(204);
    expect((await register(code, 'ana')).status).toBe(400);
    expect((await admin.api('DELETE', `/api/invites/${id}`)).status).toBe(404);
  });

  test('no se puede crear un código para quien no existe', async () => {
    expect((await admin.api('POST', '/api/invites', { kind: 'reset', username: 'nadie' })).status).toBe(404);
    expect((await admin.api('POST', '/api/invites', { kind: 'otro' })).status).toBe(400);
  });
});

test('la contraseña derivada no cambia nunca: si cambiase, nadie podría entrar', async () => {
  expect(await derivePassword(' Ana ', 'contraseña larga')).toBe(await derivePassword('ana', 'contraseña larga'.normalize('NFD')));
  expect(await derivePassword('ana', 'contraseña larga')).toBe('2a72290b9896506455bef3a0d44f024e4c8ca295eed13b4fe735a7e086387daa');
  expect(await derivePassword('berto', 'contraseña larga')).not.toBe(await derivePassword('ana', 'contraseña larga'));
});
