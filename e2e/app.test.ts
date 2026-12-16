/**
 * Prueba de punta a punta con Chrome real: el flujo completo de un entreno, con pantalla de iPhone,
 * contra el Worker de verdad (que sirve la app y la API en el mismo origen).
 */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SHOTS = process.env.SHOTS_DIR ?? '/tmp/shots';
let browser: Browser;
let context: BrowserContext;
let page: Page;
const errors: string[] = [];
const base = () => process.env.E2E_BASE_URL!;
const key = () => process.env.E2E_KEY!;
const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });
const api = (path: string) => fetch(base() + path, { headers: { 'X-API-KEY': key() } }).then((r) => r.json() as Promise<any>);

beforeAll(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-ES', timezoneId: 'Europe/Madrid',
  });
  await context.addInitScript((k) => { try { if (!localStorage.getItem('gym.key')) localStorage.setItem('gym.key', k); } catch { /* */ } }, key());
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
}, 60_000);

afterAll(async () => { await browser?.close(); });

describe('entreno completo en el móvil', () => {
  it('abre la app vacía y carga ejercicios básicos', async () => {
    await page.goto(base());
    await page.getByText('Entreno libre').waitFor();
    await shot('01-entrenar-vacio');
    await page.getByRole('button', { name: 'Cargar ejercicios básicos' }).click();
    await page.getByText('ejercicios añadidos').waitFor();
  });

  it('crea una rutina con dos ejercicios', async () => {
    await page.getByRole('button', { name: 'Rutinas' }).click();
    await page.getByRole('button', { name: 'Nueva rutina' }).click();
    await page.getByPlaceholder('Empuje, Pierna…').fill('Empuje A');
    await page.getByRole('button', { name: 'Añadir ejercicio' }).click();
    await shot('02a-selector');
    await page.getByRole('button', { name: /^Press banca/ }).first().click();
    await page.getByRole('button', { name: /Press militar/ }).click();
    await page.getByRole('button', { name: /^Añadir \(2\)/ }).click();
    await page.getByRole('button', { name: 'Unir en superserie con el siguiente' }).click();
    await shot('02-editor-rutina');
    await page.getByRole('button', { name: 'Guardar rutina' }).click();
    await page.getByText('Rutina guardada').waitFor();
    await shot('03-rutinas');
    // Los avisos se van solos
    await page.getByText('Rutina guardada').waitFor({ state: 'detached', timeout: 6000 });
  });

  it('al abrir una rutina guardada siempre salen sus ejercicios', async () => {
    for (let i = 0; i < 15; i++) {
      await page.getByRole('button', { name: /^Empuje A/ }).click();
      await page.getByRole('button', { name: 'Guardar rutina' }).waitFor();
      expect(await page.getByText('Descanso (vacío = el del ejercicio)').count(), `vez ${i + 1}`).toBe(2);
      await page.getByRole('button', { name: 'Volver' }).click();
    }
  });

  it('empieza la rutina, anota series y arranca el descanso', async () => {
    await page.getByRole('button', { name: 'Entrenar' }).click();
    await page.getByRole('button', { name: /Empuje A/ }).click();
    await page.getByRole('region', { name: 'Press banca' }).waitFor();
    await shot('04-entreno-inicio');

    // Primera serie: 60 kg con el + (3 toques de 2,5 desde la barra de 20 → 27,5), luego tecleando
    const weight = page.getByLabel('Peso', { exact: true });
    await weight.fill('60');
    await weight.blur();
    const reps = page.getByLabel('Repeticiones', { exact: true });
    await reps.fill('8');
    await reps.blur();
    await page.getByRole('button', { name: 'Más Repeticiones' }).click();
    await page.waitForFunction(() => (document.querySelector('input[aria-label="Repeticiones"]') as HTMLInputElement | null)?.value === '9');
    await shot('05-serie-activa');

    // En superserie, la primera serie no arranca descanso: pasa al otro ejercicio
    await page.getByRole('button', { name: 'HECHO' }).click();
    await page.getByRole('region', { name: 'Press militar' }).getByRole('button', { name: 'HECHO' }).waitFor();
    expect(await page.getByRole('timer').count()).toBe(0);
    await shot('06-superserie-siguiente');
  });

  it('al cerrar la ronda de la superserie arranca el descanso', async () => {
    await page.getByRole('button', { name: 'HECHO' }).click();
    await page.getByRole('timer').waitFor();
    await shot('07-descanso');
    expect(await page.getByRole('timer').textContent()).toMatch(/[0-3]:[0-5]\d/);
    await page.getByRole('button', { name: '15 segundos más' }).click();
    await page.getByRole('button', { name: 'Saltar descanso' }).click();
    await page.getByRole('timer').waitFor({ state: 'detached' });
  });

  it('termina el entreno y aparece en el historial', async () => {
    await page.getByRole('button', { name: 'Terminar' }).click();
    await page.getByRole('alertdialog').waitFor();
    await shot('08-terminar');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Terminar' }).click();
    await page.getByText('Entreno guardado').waitFor();

    await page.getByRole('button', { name: 'Historial' }).click();
    await page.getByText('Empuje A').first().waitFor();
    await shot('09-historial');
    await page.getByText('Empuje A').first().click();
    await page.getByRole('region', { name: 'Press banca' }).waitFor();
    await shot('10-detalle');
  });

  it('el análisis muestra los números del entreno', async () => {
    await page.getByRole('button', { name: 'Volver' }).click();
    await page.getByRole('button', { name: 'Análisis' }).click();
    await page.getByText('Series por semana y músculo').waitFor();
    await shot('11-analisis');
    await page.getByText('Progresión de fuerza').scrollIntoViewIfNeeded();
    await shot('12-analisis-progresion');
  });

  it('todo llegó al servidor', async () => {
    await expect.poll(async () => (await api('/api/workouts')).items?.length, { timeout: 15_000 }).toBeGreaterThan(0);
    const routines = await api('/api/routines');
    expect(JSON.stringify(routines)).toContain('Empuje A');
  });

  it('sin errores en la consola', () => {
    expect(errors).toEqual([]);
  });
});

// ---------- Cuentas: el mismo móvil pasa a tener cuenta, y luego entra un amigo ----------

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
/** Lo que ve el servidor con la sesión abierta en esa página */
const remote = (p: Page, path: string) => p.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, data: await r.json() as any }; }, path);
const openAccount = async (p: Page) => {
  await p.getByRole('button', { name: 'Entrenar' }).click();
  await p.getByRole('button', { name: 'Ajustes' }).click();
  await p.getByRole('button', { name: /contraseña, dispositivos y salir/ }).click();
  await p.getByRole('heading', { name: 'Tu cuenta' }).waitFor();
};

describe('cuentas', () => {
  let friendContext: BrowserContext;
  let friend: Page;
  let invitation = '';
  let recovery = '';
  const friendErrors: string[] = [];
  const snap = (name: string) => friend.screenshot({ path: `${SHOTS}/${name}.png` });

  beforeAll(async () => {
    friendContext = await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-ES', timezoneId: 'Europe/Madrid', userAgent: IPHONE,
    });
    friend = await friendContext.newPage();
    friend.on('pageerror', (e) => friendErrors.push(String(e)));
  });
  afterAll(async () => { await friendContext?.close(); });

  it('quien ya usaba la app crea su cuenta sin pegar la clave y conserva todo', async () => {
    await page.getByRole('button', { name: 'Entrenar' }).click();
    await shot('20-aviso-crear-cuenta');
    await page.getByRole('button', { name: /^Crea tu cuenta/ }).click();
    await page.getByLabel('Tu nombre').fill('Alejandro');
    await page.getByLabel('Usuario').fill('Alejandro');
    await page.getByLabel('Contraseña', { exact: true }).fill('corta');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page.getByRole('alert').getByText('al menos 10 caracteres').waitFor();
    await shot('21-crear-cuenta-error');
    await page.getByLabel('Contraseña', { exact: true }).fill('contraseña larga');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page.getByRole('heading', { name: 'Guarda este código' }).waitFor();
    await shot('22-codigo-recuperacion');
    // No se puede salir a medias tocando la barra de abajo
    await expect(page.getByRole('button', { name: 'Historial' }).click({ timeout: 800 })).rejects.toThrow();
    await page.getByRole('button', { name: 'Ya lo he guardado' }).click();

    await page.getByRole('button', { name: 'Historial' }).click();
    await page.getByText('Empuje A').first().waitFor();
    expect((await remote(page, '/api/workouts')).data.items).toHaveLength(1);
    expect((await fetch(`${base()}/api/workouts`, { headers: { 'X-API-KEY': key() } })).status).toBe(401);
    // La base antigua se retira sola cuando todo está a salvo en la nueva
    await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)), { timeout: 15_000 }).toEqual(['gym-admin']);
  });

  it('el administrador crea una invitación', async () => {
    await openAccount(page);
    await shot('23-tu-cuenta');
    await page.getByRole('button', { name: 'Invitar a alguien' }).click();
    invitation = (await page.getByTestId('code').textContent())!;
    expect(invitation).toMatch(/^(\w{4}-){3}\w{4}$/);
    await page.waitForTimeout(300); // animación de la hoja
    await shot('24-invitacion');
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.getByText('Invitación sin usar').waitFor();
    await page.getByText('Invitación sin usar').scrollIntoViewIfNeeded();
    await shot('25-invitaciones');
  });

  it('un amigo ve cómo instalarla y se registra pegando el mensaje entero', async () => {
    await friend.goto(base());
    await friend.getByRole('heading', { name: 'Instala Gym en tu móvil' }).waitFor();
    await snap('30-instalar');
    await friend.getByRole('button', { name: 'Seguir sin instalar' }).click();
    await friend.getByRole('heading', { name: 'Entra en tu cuenta' }).waitFor();
    await snap('31-entrar');
    await friend.getByRole('button', { name: 'Crear cuenta' }).click();
    await friend.getByLabel('Código de invitación').fill(`Te invito a Gym. Pega este código: ${invitation} Sirve una vez`);
    expect(await friend.getByLabel('Código de invitación').inputValue()).toBe(invitation);
    await friend.getByLabel('Tu nombre').fill('Berto');
    await friend.getByLabel('Usuario').fill('alejandro');
    await friend.getByLabel('Contraseña', { exact: true }).fill('contraseña de berto');
    await friend.getByRole('button', { name: 'Crear cuenta' }).click();
    await friend.getByRole('alert').getByText('Ese usuario ya está cogido').waitFor();
    await friend.getByLabel('Usuario').fill('berto');
    await snap('32-registro');
    await friend.getByRole('button', { name: 'Crear cuenta' }).click();
    await friend.getByRole('heading', { name: 'Guarda este código' }).waitFor();
    recovery = (await friend.getByTestId('code').textContent())!;
    await friend.getByRole('button', { name: 'Ya lo he guardado' }).click();
  });

  it('empieza vacío, con los mismos ejercicios básicos, y no ve nada del otro', async () => {
    await friend.getByRole('button', { name: 'Cargar ejercicios básicos' }).click();
    await friend.getByText('23 ejercicios añadidos').waitFor();
    await friend.getByRole('button', { name: 'Historial' }).click();
    await friend.getByText('Todavía no has terminado ningún entreno').waitFor();
    await expect.poll(async () => (await remote(friend, '/api/exercises')).data.length, { timeout: 15_000 }).toBe(23);
    expect((await remote(friend, '/api/workouts')).data.items).toEqual([]);
  });

  it('sin red, la app se abre y se puede entrenar', async () => {
    await friend.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await friendContext.setOffline(true);
    await friend.reload();
    await friend.getByRole('button', { name: 'Entreno libre' }).click();
    await friend.getByRole('button', { name: 'Terminar' }).waitFor();
    await friendContext.setOffline(false);
  });

  it('con la sesión caducada sigue entrenando y, al volver a entrar, se sube todo', async () => {
    await friendContext.clearCookies();
    await friend.reload();
    await friend.getByRole('button', { name: 'Terminar' }).click();
    await friend.getByRole('alertdialog').getByRole('button').last().click();
    await friend.getByRole('button', { name: /^Vuelve a entrar/ }).waitFor();
    await snap('33-sesion-caducada');
    await friend.getByRole('button', { name: /^Vuelve a entrar/ }).click();
    expect(await friend.getByLabel('Usuario').inputValue()).toBe('berto');
    await friend.getByLabel('Contraseña', { exact: true }).fill('me equivoco');
    await friend.getByRole('button', { name: 'Entrar', exact: true }).click();
    await friend.getByRole('alert').getByText('no son correctos').waitFor();
    await snap('34-entrar-error');
    await friend.getByLabel('Contraseña', { exact: true }).fill('contraseña de berto');
    await friend.getByRole('button', { name: 'Entrar', exact: true }).click();
    await friend.getByRole('button', { name: /^Vuelve a entrar/ }).waitFor({ state: 'detached' });
    await friend.getByRole('button', { name: 'Entreno libre' }).waitFor();
  });

  it('cierra sesión, se borra el móvil y con el código de recuperación pone otra contraseña', async () => {
    await openAccount(friend);
    await snap('35-cuenta-amigo');
    expect(await friend.getByRole('button', { name: 'Invitar a alguien' }).count()).toBe(0);
    await friend.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await friend.getByRole('alertdialog').getByRole('button', { name: 'Cerrar sesión' }).click();
    await friend.getByRole('heading', { name: 'Entra en tu cuenta' }).waitFor();
    await expect.poll(() => friend.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);

    await friend.getByRole('button', { name: '¿Has olvidado la contraseña?' }).click();
    await friend.getByLabel('Usuario').fill('berto');
    await friend.getByLabel('Código de recuperación').fill(recovery.toLowerCase());
    await friend.getByLabel('Contraseña nueva', { exact: true }).fill('otra contraseña');
    await snap('36-olvidada');
    await friend.getByRole('button', { name: 'Cambiar contraseña' }).click();
    await friend.getByRole('heading', { name: 'Guarda este código' }).waitFor();
    expect(await friend.getByTestId('code').textContent()).not.toBe(recovery);
    await friend.getByRole('button', { name: 'Ya lo he guardado' }).click();
    // Los datos han vuelto
    await friend.getByRole('button', { name: 'Rutinas' }).click();
    await friend.getByRole('radio', { name: 'Ejercicios' }).click();
    await friend.getByText('Press banca', { exact: true }).waitFor();
  });

  it('en Grupo se ve a los demás, con sus récords y entrenos', async () => {
    await friend.getByRole('button', { name: 'Grupo' }).click();
    await friend.getByRole('button', { name: /Alejandro/ }).waitFor();
    await snap('40-grupo');
    await friend.getByRole('button', { name: /Alejandro/ }).click();
    await friend.getByRole('list', { name: 'Resumen' }).getByText('Semana de racha').waitFor();
    await friend.getByText('60 kg × 9').waitFor();
    await snap('41-amigo-records');
    await friend.getByRole('radio', { name: 'Entrenos' }).click();
    await friend.getByText('Empuje A').waitFor();
    await snap('42-amigo-entrenos');
  });

  it('copia una rutina y queda como suya', async () => {
    await friend.getByRole('radio', { name: 'Rutinas' }).click();
    await snap('43-amigo-rutinas');
    await friend.getByRole('button', { name: 'Copiar Empuje A a mis rutinas' }).click();
    await friend.getByText('Rutina copiada').waitFor();
    await friend.getByRole('button', { name: 'Ver', exact: true }).click();
    await friend.getByRole('heading', { name: 'Press banca' }).or(friend.getByText('Press banca', { exact: true })).first().waitFor();
    await snap('44-rutina-copiada');
    await expect.poll(async () => (await remote(friend, '/api/routines')).data.map((r: any) => [r.name, r.exercises.length]), { timeout: 15_000 }).toEqual([['Empuje A', 2]]);
    expect((await remote(friend, '/api/exercises')).data).toHaveLength(23); // ya los tenía: no crea ninguno
  });

  it('con el perfil privado solo se ve nombre y avatar, y sin red se explica', async () => {
    await openAccount(page);
    await page.getByRole('checkbox', { name: 'Perfil privado' }).click();
    await page.getByText('Los demás solo ven tu nombre y tu avatar.').waitFor();
    await page.getByText('Privacidad').scrollIntoViewIfNeeded();
    await shot('45-privacidad');
    await friend.getByRole('button', { name: 'Entrenar' }).click();
    await friend.getByRole('button', { name: 'Grupo' }).click();
    await friend.getByText('Perfil privado').waitFor();
    expect(await friend.getByRole('button', { name: /Alejandro/ }).count()).toBe(0);
    await snap('46-grupo-privado');

    await friendContext.setOffline(true);
    await friend.getByRole('button', { name: 'Entrenar' }).click();
    await friend.getByRole('button', { name: 'Grupo' }).click();
    await friend.getByText('Para ver a tus amigos hace falta internet').waitFor();
    await snap('47-grupo-sin-red');
    await friendContext.setOffline(false);
    await friend.getByRole('button', { name: 'Reintentar' }).click();
    await friend.getByText('Perfil privado').waitFor();
  });

  it('mi perfil enseña mis números, también sin red', async () => {
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Grupo' }).click();
    await page.getByRole('button', { name: /Tu perfil/ }).click();
    await page.getByText('1RM 78 kg').waitFor();
    await shot('48-mi-perfil');
    await context.setOffline(false);
  });

  it('el inicio de semana y el descanso por defecto se aplican', async () => {
    await page.getByRole('button', { name: 'Entrenar' }).click();
    await page.getByRole('button', { name: 'Ajustes' }).click();
    await page.getByRole('radio', { name: 'Domingo' }).click();
    await page.getByLabel('Descanso por defecto').last().fill('150');
    await page.getByRole('region', { name: 'Entrenamiento' }).scrollIntoViewIfNeeded();
    await shot('49-ajustes');
    await page.getByRole('button', { name: 'Rutinas' }).click();
    await page.getByRole('radio', { name: 'Ejercicios' }).click();
    await page.getByRole('button', { name: 'Nuevo ejercicio' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === '150'));
    await page.getByRole('button', { name: 'Volver' }).click();
  });

  it('borra su cuenta y desaparece del servidor', async () => {
    await openAccount(friend);
    await friend.getByRole('button', { name: 'Borrar mi cuenta' }).click();
    await friend.getByLabel('Escribe berto para confirmar').fill('berto');
    await snap('37-borrar-cuenta');
    await friend.getByRole('button', { name: 'Borrar para siempre' }).click();
    await friend.getByRole('heading', { name: 'Entra en tu cuenta' }).waitFor();
    expect((await remote(friend, '/api/auth/me')).status).toBe(401);
    expect((await remote(page, '/api/workouts')).data.items).toHaveLength(1);
  });

  it('sin errores en las pantallas', () => // Sin red a propósito: ese aviso del navegador es el esperado
    expect([...errors, ...friendErrors].filter((e) => !e.includes('ERR_INTERNET_DISCONNECTED'))).toEqual([]));
});
