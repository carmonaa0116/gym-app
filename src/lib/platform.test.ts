import { describe, expect, it } from 'vitest';
import { accountProblem, findCode } from '../../shared/account';
import { detectPlace } from './platform';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';

describe('dónde se abre la app', () => {
  it.each([
    ['Safari en iPhone', IPHONE, false, 'ios'],
    ['instalada en iPhone', IPHONE, true, 'app'],
    ['Instagram en iPhone', `${IPHONE} Instagram 400.0`, false, 'embedded'],
    ['Chrome en Android', ANDROID, false, 'android'],
    ['dentro de otra app en Android', ANDROID.replace('Pixel 9)', 'Pixel 9; wv)'), false, 'embedded'],
    ['ordenador', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36', false, 'app'],
  ] as const)('%s', (_name, agent, standalone, place) => expect(detectPlace(agent, standalone)).toBe(place));
  it('un iPad se presenta como Mac', () => expect(detectPlace('Mozilla/5.0 (Macintosh; Intel Mac OS X)', false, true)).toBe('ios'));
});

describe('código pegado', () => {
  it('lo encuentra dentro del mensaje entero', () => {
    expect(findCode('Entra en https://gym-app.gym-loschavales.workers.dev y pega este código: 7kqf-2M9X-ABCD-0123\nCaduca en 7 días.')).toBe('7KQF-2M9X-ABCD-0123');
    expect(findCode('7KQF2M9XABCD0123')).toBe('7KQF2M9XABCD0123');
    expect(findCode(' 7KQF 2M9X ABCD 0123 ')).toBe('7KQF 2M9X ABCD 0123');
  });
  it('no confunde texto normal ni una clave larga con un código', () => {
    expect(findCode('hola')).toBeNull();
    expect(findCode('esto pasa cada vez')).toBeNull();
    expect(findCode('a8F3kZ91mQ7pX2vB5nT6yR4wE0sD8gH1jL3cK7uI9oP')).toBeNull();
  });
});

it('explica qué falta al crear la cuenta', () => {
  expect(accountProblem({ name: 'Ana', username: ' Ana ', password: '1234567890' })).toBeNull();
  expect(accountProblem({ name: ' ', username: 'ana' })).toMatch(/nombre/);
  expect(accountProblem({ username: 'añ' })).toMatch(/usuario/);
  expect(accountProblem({ password: 'corta' })).toMatch(/10/);
});
