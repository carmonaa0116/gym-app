import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test } from 'vitest';
import { call, claimAdmin, derived, exercise, resetDb, session, signUp, type TestUser } from './helpers';

let admin: TestUser;
let ana: TestUser;
beforeEach(async () => { await resetDb(); admin = await claimAdmin(); ana = await signUp(admin, 'ana'); });

describe('nombre y color', () => {
  test('se pueden cambiar', async () => {
    const r = await ana.api('PATCH', '/api/auth/me', { name: ' Ana María ', color: 'green' });
    expect(r.data.user).toMatchObject({ username: 'ana', name: 'Ana María', color: 'green' });
    expect((await ana.api('GET', '/api/auth/me')).data.user).toEqual(r.data.user);
  });

  test('no se puede cambiar nada más, ni poner datos no válidos', async () => {
    for (const body of [{ username: 'otra' }, { is_admin: true }, { id: 'admin' }, { name: ' ' }, { color: 'negro' }, {}]) {
      expect((await ana.api('PATCH', '/api/auth/me', body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await ana.api('GET', '/api/auth/me')).data.user).toMatchObject({ id: ana.id, username: 'ana', name: 'ana', is_admin: false });
  });
});

describe('borrar la cuenta', () => {
  const TABLES = ['sets', 'workout_exercises', 'workouts', 'routine_exercises', 'routines', 'exercise_secondary_muscles', 'exercises', 'muscle_targets', 'settings', 'sessions'];
  const counts = async (id: string) => Promise.all(TABLES.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`).bind(id).first<number>('n')));
  const fill = (u: TestUser) => u.api('POST', '/api/sync', { cursor: {}, changes: {
    exercises: [exercise('ex', 'chest', { secondary_muscles: [{ muscle_id: 'triceps' }] })],
    routines: [{ id: 'r', name: 'R', created_at: 1, updated_at: 1 }],
    routine_exercises: [{ id: 're', routine_id: 'r', exercise_id: 'ex', position: 0, updated_at: 1 }],
    ...session('w', '2026-12-14', [['ex', [['working', 80, 8]]]], { routine_id: 'r' }),
  } });

  test('elimina todo lo suyo y nada de los demás', async () => {
    await fill(ana);
    await fill(admin);
    expect((await counts(ana.id)).every((n) => n! > 0)).toBe(true);
    const others = await counts(admin.id);
    await admin.api('POST', '/api/invites', { kind: 'reset', username: 'ana' });

    const r = await ana.api('DELETE', '/api/auth/me', { username: ' Ana ' });
    expect(r.status).toBe(204);
    expect(r.setCookie).toContain('Max-Age=0');
    expect((await counts(ana.id)).every((n) => n === 0)).toBe(true);
    expect(await counts(admin.id)).toEqual(others);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first('n')).toBe(1);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    expect((await ana.api('GET', '/api/auth/me')).status).toBe(401);
    expect((await call('POST', '/api/auth/login', { username: 'ana', password: await derived('ana', 'contraseña larga') })).status).toBe(401);
  });

  test('hay que escribir bien el usuario', async () => {
    for (const body of [{}, { username: '' }, { username: 'alejandro' }]) expect((await ana.api('DELETE', '/api/auth/me', body)).status).toBe(400);
    expect((await ana.api('GET', '/api/auth/me')).status).toBe(200);
  });

  test('el único administrador no puede borrar la suya', async () => {
    const r = await admin.api('DELETE', '/api/auth/me', { username: 'alejandro' });
    expect(r.status).toBe(409);
    expect((await admin.api('GET', '/api/auth/me')).status).toBe(200);
  });

  test('el usuario queda libre', async () => {
    await ana.api('DELETE', '/api/auth/me', { username: 'ana' });
    const again = await signUp(admin, 'ana');
    expect(again.id).not.toBe(ana.id);
  });
});

test('si el móvil cree ser otra persona, no se guarda nada', async () => {
  // Pasa con dos pestañas: en una cambias de cuenta y la otra sigue con los datos de la anterior
  const send = (account: string) => call('POST', '/api/sync', { cursor: {}, changes: { exercises: [exercise('x', 'chest')] } }, { Cookie: ana.cookie, 'X-Account': account });
  expect((await send(admin.id)).status).toBe(409);
  expect((await ana.api('GET', '/api/exercises')).data).toEqual([]);
  expect((await send(ana.id)).status).toBe(200);
});
