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

it('se vuelve a abrir, con red y sin ella', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.getByText('Entreno libre').waitFor();
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Entreno libre').waitFor();
});
