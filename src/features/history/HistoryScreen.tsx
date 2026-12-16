import { ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { flattenSets } from '../../../shared/metrics';
import { useFinishedWorkouts, useMetricsData } from '../../data/queries';
import { Empty } from '../../components/ui';
import { fmtDay, fmtDuration, fmtKg, fmtMonth } from '../../lib/format';
import { goTab, openOverlay } from '../../lib/nav';
import { Button } from '../../components/ui';

export function HistoryScreen() {
  const workouts = useFinishedWorkouts();
  const data = useMetricsData();

  const totals = useMemo(() => {
    const m = new Map<string, { sets: number; kg: number }>();
    if (!data) return m;
    for (const s of flattenSets(data)) {
      const t = m.get(s.workout_id) ?? { sets: 0, kg: 0 };
      t.sets += s.is_effective;
      t.kg += s.tonnage_kg;
      m.set(s.workout_id, t);
    }
    return m;
  }, [data]);

  const months = useMemo(() => {
    const groups: { label: string; items: typeof workouts }[] = [];
    for (const w of workouts) {
      const label = fmtMonth(w.local_date);
      const last = groups.at(-1);
      if (last?.label === label) last.items.push(w);
      else groups.push({ label, items: [w] });
    }
    return groups;
  }, [workouts]);

  return (
    <div className="flex h-full flex-col">
      <header className="pt-safe border-b border-line px-4 pb-2">
        <h1 className="text-xl font-extrabold">Historial</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8">
        {!workouts.length && (
          <Empty title="Todavía no has terminado ningún entreno">
            Cuando termines uno aparecerá aquí con sus series y su tonelaje.
            <Button tone="primary" className="mt-4" onClick={() => goTab('train')}>Ir a entrenar</Button>
          </Empty>
        )}
        {months.map(({ label, items }) => (
          <section key={label} aria-label={label}>
            <h2 className="sticky top-0 bg-bg px-1 py-3 text-sm font-bold text-dim">{label}</h2>
            <ul className="space-y-2">
              {items.map((w) => {
                const t = totals.get(w.id);
                return (
                  <li key={w.id}>
                    <button onClick={() => openOverlay({ kind: 'workout', id: w.id })} className="flex min-h-20 w-full items-center gap-3 rounded-2xl bg-surface p-4 text-left active:bg-raised">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-extrabold">{w.name}</span>
                        <span className="block text-sm text-dim">{fmtDay(w.local_date)} · {fmtDuration(w.ended_at ? (w.ended_at - w.started_at) / 1000 : null)}</span>
                      </span>
                      <span className="text-right">
                        <span className="num block text-2xl">{t ? fmtKg(t.kg) : '–'}</span>
                        <span className="block text-sm text-dim">{t?.sets ?? 0} series efectivas</span>
                      </span>
                      <ChevronRight size={20} className="text-faint" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
