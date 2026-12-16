import { expect, it } from 'vitest';
import { weekOf, weekStreak } from '../../shared/metrics';

// 2026-12-16 es miércoles
it('cuenta semanas seguidas, y la actual no rompe la racha hasta que acaba', () => {
  expect(weekStreak([], '2026-12-16')).toBe(0);
  expect(weekStreak(['2026-12-14'], '2026-12-16')).toBe(1);
  expect(weekStreak(['2026-12-07', '2026-12-01', '2026-12-02'], '2026-12-16')).toBe(2);
  expect(weekStreak(['2026-12-16', '2026-12-07', '2026-11-24'], '2026-12-16')).toBe(2); // falta una semana en medio
  expect(weekStreak(['2026-12-05'], '2026-12-16')).toBe(0);
});

it('depende de en qué día empieza la semana', () => {
  expect([weekOf('2026-12-13'), weekOf('2026-12-13', 'sunday')]).toEqual(['2026-12-07', '2026-12-13']);
  expect(weekStreak(['2026-12-13', '2026-12-12'], '2026-12-16')).toBe(1);
  expect(weekStreak(['2026-12-13', '2026-12-12'], '2026-12-16', 'sunday')).toBe(2);
});

it('cruza el año y el cambio de hora sin saltarse semanas', () => {
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2027, 3, 14) - i * 7 * 86_400_000).toISOString().slice(0, 10));
  expect(weekStreak(days, '2027-04-14')).toBe(60);
});
