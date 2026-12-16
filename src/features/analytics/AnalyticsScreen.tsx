import { useMemo, useState } from 'react';
import type { Range, VolumeStatus } from '../../../shared/types';
import { computeOverview, computeProgress, parseWeekStart, weekOf } from '../../../shared/metrics';
import { useMetricsData, useMuscles, useSetting } from '../../data/queries';
import { buildCsv, buildJson, loadTables, saveFile } from '../../data/export';
import { Button, cx, Empty, Segmented } from '../../components/ui';
import { fmtKg, fmtNum, fmtShortDay, localDay } from '../../lib/format';
import { toast } from '../../lib/toast';
import { BarChart, HBars, LineChart, type Point } from './charts';
import { Download } from 'lucide-react';

const RANGES: { value: Range; label: string }[] = [
  { value: '7d', label: '7 días' }, { value: '30d', label: '30 días' }, { value: '90d', label: '90 días' }, { value: 'all', label: 'Todo' },
];

const STATUS: Record<VolumeStatus, { label: string; color: string }> = {
  insufficient: { label: 'Por debajo', color: 'var(--color-faint)' },
  maintenance: { label: 'Mantenimiento', color: 'var(--color-plate-blue)' },
  optimal: { label: 'Óptimo', color: 'var(--color-plate-green)' },
  excessive: { label: 'Te pasas', color: 'var(--color-plate-red)' },
};

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-3xl bg-surface p-4">
      <h2 className="text-lg font-extrabold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-dim">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function AnalyticsScreen() {
  const [range, setRange] = useState<Range>('30d');
  const data = useMetricsData();
  const today = localDay();
  const weekStart = parseWeekStart(useSetting('week_start', 'monday'));
  const overview = useMemo(() => (data ? computeOverview(data, range, today, weekStart) : null), [data, range, today, weekStart]);

  return (
    <div className="flex h-full flex-col">
      <header className="pt-safe border-b border-line px-4 pb-2">
        <h1 className="text-xl font-extrabold">Análisis</h1>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-8 pt-3">
        <Segmented label="Periodo" value={range} onChange={setRange} options={RANGES} />
        {!data || !overview ? null : overview.sessions.length === 0 ? (
          <Empty title="Sin entrenos en este periodo">Termina un entreno y aquí verás tu volumen, tu tonelaje y tu progresión.</Empty>
        ) : (
          <Content range={range} overview={overview} data={data} />
        )}
      </div>
    </div>
  );
}

function Content({ range, overview, data }: { range: Range; overview: NonNullable<ReturnType<typeof computeOverview>>; data: NonNullable<ReturnType<typeof useMetricsData>> }) {
  const muscles = useMuscles();
  const weekStart = parseWeekStart(useSetting('week_start', 'monday'));
  const [open, setOpen] = useState<string | null>(null);

  const totalSets = Math.round(overview.muscles.reduce((s, m) => s + m.sets, 0));
  const totalKg = overview.sessions.reduce((s, x) => s + x.tonnage_kg, 0);

  // Tonelaje: por sesión; si hay muchas, por semana para que las barras no se conviertan en pelo
  const tonnage: { points: Point[]; weekly: boolean } = useMemo(() => {
    if (overview.sessions.length <= 40) {
      return { weekly: false, points: overview.sessions.map((s) => ({ label: fmtShortDay(s.local_date), value: s.tonnage_kg / 1000, detail: s.name })) };
    }
    const weeks = new Map<string, number>();
    for (const s of overview.sessions) {
      const week = weekOf(s.local_date, weekStart);
      weeks.set(week, (weeks.get(week) ?? 0) + s.tonnage_kg);
    }
    return { weekly: true, points: [...weeks].sort(([a], [b]) => (a < b ? -1 : 1)).map(([week, kg]) => ({ label: fmtShortDay(week), value: kg / 1000, detail: 'semana' })) };
  }, [overview, weekStart]);

  const volumeRows = overview.muscles.filter((m) => m.sets > 0 || m.weekly_avg > 0);
  const distribution = [...overview.muscles].filter((m) => m.share_pct > 0).sort((a, b) => b.share_pct - a.share_pct);
  const byTonnage = [...overview.muscles].filter((m) => m.tonnage_kg > 0).sort((a, b) => b.tonnage_kg - a.tonnage_kg);

  const exportAs = async (format: 'json' | 'csv') => {
    const how = await saveFile(format === 'json' ? await buildJson() : buildCsv(await loadTables()), format);
    if (how === 'downloaded') toast('Archivo descargado');
  };

  return (
    <>
      <div className="grid grid-cols-3 gap-2" role="list" aria-label="Resumen">
        {[
          { label: 'Entrenos', value: String(overview.sessions.length) },
          { label: 'Series efectivas', value: String(totalSets) },
          { label: 'Tonelaje', value: fmtKg(totalKg) },
        ].map((t) => (
          <div key={t.label} role="listitem" className="rounded-2xl bg-surface p-3">
            <p className="num text-3xl">{t.value}</p>
            <p className="text-xs font-semibold text-dim">{t.label}</p>
          </div>
        ))}
      </div>

      <Section title="Series por semana y músculo" hint="Media semanal de series efectivas. Los secundarios cuentan una fracción.">
        <ul className="space-y-3">
          {volumeRows.map((m) => {
            const g = muscles.find((x) => x.id === m.muscle_id);
            if (!g) return null;
            const scale = Math.max(g.sets_optimal_max * 1.4, m.weekly_avg * 1.05, 1);
            const pct = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
            const st = STATUS[m.status];
            const weekly: Point[] = overview.weekly.filter((w) => w.muscle_id === m.muscle_id).map((w) => ({ label: fmtShortDay(w.week), value: w.sets, detail: 'semana del' }));
            return (
              <li key={m.muscle_id}>
                <button onClick={() => setOpen(open === m.muscle_id ? null : m.muscle_id)} aria-expanded={open === m.muscle_id} className="block w-full text-left">
                  <span className="flex items-baseline justify-between">
                    <span className="font-bold">{m.name}</span>
                    <span className="text-sm font-semibold text-dim"><span className="num text-xl text-ink">{fmtNum(m.weekly_avg, 1)}</span> series/sem · {st.label}</span>
                  </span>
                  <span className="relative mt-1.5 block h-3 rounded-full bg-raised">
                    {/* zona óptima */}
                    <span className="absolute inset-y-0 rounded-full bg-plate-green/20" style={{ left: pct(g.sets_optimal_min), width: `calc(${pct(g.sets_optimal_max)} - ${pct(g.sets_optimal_min)})` }} />
                    <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: pct(m.weekly_avg), background: st.color, minWidth: m.weekly_avg > 0 ? 6 : 0 }} />
                  </span>
                </button>
                {open === m.muscle_id && (
                  <div className="mt-3 rounded-2xl bg-bg p-3">
                    <BarChart data={weekly} unit="series" caption={`Series semanales de ${m.name}`} color={st.color}
                      refs={[{ value: g.sets_optimal_min, label: `óptimo desde ${g.sets_optimal_min}` }]} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-faint">Franja verde = rango óptimo de cada músculo. Puedes cambiar los umbrales en Ajustes.</p>
      </Section>

      <Section title={tonnage.weekly ? 'Tonelaje por semana' : 'Tonelaje por entreno'} hint="Peso × repeticiones, sin calentamientos.">
        <BarChart data={tonnage.points} unit="t" caption="Tonelaje" />
      </Section>

      {byTonnage.length > 0 && (
        <Section title="Tonelaje por músculo" hint="Cada serie cuenta solo para su músculo principal.">
          <HBars rows={byTonnage.map((m) => ({ id: m.muscle_id, label: m.name, value: m.tonnage_kg, text: fmtKg(m.tonnage_kg) }))} />
        </Section>
      )}

      {distribution.length > 0 && (
        <Section title="Reparto del trabajo" hint="Porcentaje de series efectivas de cada músculo.">
          <HBars rows={distribution.map((m) => ({ id: m.muscle_id, label: m.name, value: m.share_pct, text: `${fmtNum(m.share_pct, 0)} %` }))} color="var(--color-plate-yellow)" />
        </Section>
      )}

      <ProgressSection data={data} range={range} />

      <Section title="Exportar">
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => void exportAs('csv')}><Download size={18} />Excel (CSV)</Button>
          <Button onClick={() => void exportAs('json')}><Download size={18} />Copia (JSON)</Button>
        </div>
      </Section>
    </>
  );
}

function ProgressSection({ data, range }: { data: NonNullable<ReturnType<typeof useMetricsData>>; range: Range }) {
  const today = localDay();
  const [metric, setMetric] = useState<'e1rm' | 'top'>('e1rm');
  const [picked, setPicked] = useState<string | null>(null);

  // Ejercicios con series hechas en el periodo, el más reciente primero
  const options = useMemo(() => {
    const done = new Map<string, number>();
    const byEntry = new Map(data.workoutExercises.filter((e) => !e.deleted_at).map((e) => [e.id, e]));
    const workouts = new Map(data.workouts.filter((w) => !w.deleted_at).map((w) => [w.id, w]));
    for (const s of data.sets) {
      if (s.deleted_at || s.completed_at == null) continue;
      const entry = byEntry.get(s.workout_exercise_id);
      const w = entry && workouts.get(entry.workout_id);
      if (entry && w) done.set(entry.exercise_id, Math.max(done.get(entry.exercise_id) ?? 0, w.started_at));
    }
    return data.exercises.filter((e) => done.has(e.id) && e.tracking_type !== 'time').sort((a, b) => done.get(b.id)! - done.get(a.id)!);
  }, [data]);

  const exerciseId = picked && options.some((o) => o.id === picked) ? picked : options[0]?.id;
  const progress = useMemo(() => (exerciseId ? computeProgress(data, exerciseId, range, today) : null), [data, exerciseId, range, today]);

  if (!options.length) return null;

  const series: Point[] = (progress?.points ?? [])
    .filter((p) => (metric === 'e1rm' ? p.e1rm_kg !== null : p.top_weight_kg > 0))
    .map((p) => ({ label: fmtShortDay(p.local_date), value: (metric === 'e1rm' ? p.e1rm_kg : p.top_weight_kg) ?? 0, detail: `${p.sets} series` }));
  const best = metric === 'e1rm' ? progress?.best.e1rm_kg : progress?.best.top_weight_kg;

  return (
    <Section title="Progresión de fuerza" hint="Mejor serie de cada entreno. El 1RM es una estimación (Epley) con series de 1 a 12 repeticiones.">
      <label className="block">
        <span className="sr-only">Ejercicio</span>
        <select value={exerciseId} onChange={(e) => setPicked(e.target.value)} className="min-h-12 w-full rounded-xl bg-raised px-4 font-bold text-ink">
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </label>
      <div className="mt-3">
        <Segmented label="Medida" value={metric} onChange={setMetric} options={[{ value: 'e1rm', label: '1RM estimado' }, { value: 'top', label: 'Peso máximo' }]} />
      </div>
      <div className="mt-3">
        <LineChart data={series} unit="kg" caption={`Progresión de ${progress?.name ?? ''}`} />
      </div>
      {best != null && <p className={cx('mt-2 text-sm text-dim')}>Mejor del periodo: <span className="num text-xl text-ink">{fmtNum(best, 1)} kg</span></p>}
    </Section>
  );
}
