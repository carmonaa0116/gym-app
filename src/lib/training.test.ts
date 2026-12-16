import { describe, expect, it } from 'vitest';
import { platesPerSide, prefillSets, suggestNext, warmupSets, type PastSet } from './training';

const set = (weight: number, reps: number, set_type: PastSet['set_type'] = 'working'): PastSet => ({ set_type, weight_kg: weight, reps, duration_sec: null });

describe('suggestNext', () => {
  it('sube peso cuando todas las series efectivas llegan al máximo del rango', () => {
    const past = [set(80, 10), set(80, 10), set(80, 10)];
    expect(suggestNext(past, { repMin: 6, repMax: 10, step: 2.5 })).toEqual({ kind: 'increase', weight_kg: 82.5, reps: 6 });
  });

  it('mantiene el peso y pide una repetición más si alguna serie no llega al máximo', () => {
    const past = [set(80, 10), set(80, 8), set(80, 7)];
    expect(suggestNext(past, { repMin: 6, repMax: 10, step: 2.5 })).toEqual({ kind: 'repeat', weight_kg: 80, reps: 8 });
  });

  it('ignora calentamientos y no pasa del máximo del rango', () => {
    const past = [set(40, 12, 'warmup'), set(80, 9), set(80, 9)];
    const s = suggestNext(past, { repMin: 6, repMax: 10, step: 2.5 });
    expect(s).toEqual({ kind: 'repeat', weight_kg: 80, reps: 10 });
  });

  it('sin historial no sugiere nada', () => {
    expect(suggestNext([], { step: 2.5 })).toBeNull();
    expect(suggestNext([set(40, 12, 'warmup')], { step: 2.5 })).toBeNull();
  });

  it('sin rango definido nunca sube peso', () => {
    expect(suggestNext([set(80, 20)], { step: 2.5 })).toEqual({ kind: 'repeat', weight_kg: 80, reps: 21 });
  });
});

describe('prefillSets', () => {
  it('copia serie a serie lo de la última vez y repite la última si hay más series', () => {
    const rows = prefillSets([set(80, 8), set(80, 7), set(30, 5, 'warmup')], 3);
    expect(rows.map((r) => [r.weight_kg, r.reps])).toEqual([[80, 8], [80, 7], [80, 7]]);
  });

  it('sin historial usa los valores del objetivo y siempre devuelve al menos una serie', () => {
    expect(prefillSets([], 0, { reps: 10 })).toEqual([{ set_type: 'working', weight_kg: null, reps: 10, duration_sec: null }]);
  });
});

describe('warmupSets', () => {
  it('genera 40, 60 y 80 % redondeados al escalón y siempre por debajo del peso de trabajo', () => {
    expect(warmupSets(100, 2.5)).toEqual([{ weight_kg: 40, reps: 10 }, { weight_kg: 60, reps: 5 }, { weight_kg: 80, reps: 3 }]);
    expect(warmupSets(82.5, 2.5)).toEqual([{ weight_kg: 32.5, reps: 10 }, { weight_kg: 50, reps: 5 }, { weight_kg: 65, reps: 3 }]);
  });

  it('con pesos muy bajos no repite ni iguala el peso de trabajo', () => {
    expect(warmupSets(5, 2.5)).toEqual([{ weight_kg: 2.5, reps: 10 }]);
    expect(warmupSets(2.5, 2.5)).toEqual([]);
  });
});

describe('platesPerSide', () => {
  const all = [25, 20, 15, 10, 5, 2.5, 1.25];
  it('calcula los discos de cada lado', () => {
    expect(platesPerSide(100, 20, all)).toEqual({ plates: [25, 15], remainder: 0 });
    expect(platesPerSide(62.5, 20, all)).toEqual({ plates: [20, 1.25], remainder: 0 });
  });
  it('avisa si no se puede llegar exacto', () => {
    expect(platesPerSide(61, 20, all)?.remainder).toBeCloseTo(1); // sobra 0,5 kg por lado
  });
  it('devuelve null si el peso es menor que la barra', () => {
    expect(platesPerSide(15, 20, all)).toBeNull();
  });
});
