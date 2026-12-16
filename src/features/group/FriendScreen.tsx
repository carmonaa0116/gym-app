import { Copy } from 'lucide-react';
import { useState } from 'react';
import type { FriendProfile, SharedRecord, SharedRoutine, SharedWorkout } from '../../../shared/group';
import { getFriend } from '../../data/account';
import { copySharedRoutine } from '../../data/actions';
import { Button, cx, Empty, Page, Segmented } from '../../components/ui';
import { fmtDay, fmtDuration, fmtNum } from '../../lib/format';
import { closeOverlay, goTab, openOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';
import { useRemote } from '../account/parts';
import { describeSet } from '../train/ExerciseCard';
import { Identity, RecordRow, RemoteProblem, StatTiles } from './parts';

type View = 'records' | 'workouts' | 'routines';

/** Perfil de un amigo, solo para mirar. Lo único que se puede hacer es copiar una rutina. */
export function FriendScreen({ username }: { username: string }) {
  const { data, error, reload } = useRemote(() => getFriend(username));
  const [view, setView] = useState<View>('records');
  return (
    <Page title={data?.name ?? `@${username}`} onBack={closeOverlay}>
      <div className="space-y-5 px-4 pb-12 pt-5">
        {error && !data && <RemoteProblem error={error} onRetry={() => void reload()} />}
        {!error && !data && <p className="py-16 text-center text-dim">Cargando…</p>}
        {data && (
          <>
            <Identity name={data.name} username={data.username} color={data.color} since={data.created_at} />
            <StatTiles {...data} hint="Los kilos no incluyen el peso corporal." />
            <Segmented label="Ver" value={view} onChange={setView} options={[{ value: 'records', label: 'Récords' }, { value: 'workouts', label: 'Entrenos' }, { value: 'routines', label: 'Rutinas' }]} />
            {view === 'records' && <Records records={data.records} />}
            {view === 'workouts' && <Workouts workouts={data.recent} />}
            {view === 'routines' && <Routines friend={data} />}
          </>
        )}
      </div>
    </Page>
  );
}

function Records({ records }: { records: SharedRecord[] }) {
  if (!records.length) return <Empty title="Todavía sin récords" />;
  return (
    <ul className="space-y-2">
      {records.map((r) => <RecordRow key={r.exercise} exercise={r.exercise} value={describeSet(r, { ...r, duration_sec: null })} e1rm={r.e1rm_kg === null ? null : `${fmtNum(r.e1rm_kg, 1)} kg`} />)}
    </ul>
  );
}

function Workouts({ workouts }: { workouts: SharedWorkout[] }) {
  if (!workouts.length) return <Empty title="Todavía no ha terminado ningún entreno" />;
  return (
    <ul className="space-y-3">
      {workouts.map((w, i) => (
        <li key={i} className="rounded-2xl bg-surface p-4">
          <p className="text-lg font-extrabold">{w.name}</p>
          <p className="text-sm text-dim">{fmtDay(w.local_date)} · {fmtDuration(w.duration_sec)}</p>
          <ul className="mt-3 space-y-2">
            {w.exercises.map((e, j) => (
              <li key={j}>
                <p className="font-bold">{e.name}</p>
                <p className="num flex flex-wrap gap-x-4 gap-y-0.5 text-lg">
                  {e.sets.map((s, k) => <span key={k} className={cx(s.set_type === 'warmup' ? 'text-faint' : 'text-dim')}>{describeSet(e, s)}</span>)}
                </p>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

const reps = (min: number | null, max: number | null) => (min && max && min !== max ? `${min}-${max}` : String(max ?? min ?? ''));

function Routines({ friend }: { friend: FriendProfile }) {
  const [busy, setBusy] = useState(false);
  const copy = async (r: SharedRoutine) => {
    setBusy(true);
    try {
      const { id, created } = await copySharedRoutine(r, friend.name);
      const extra = created ? ` con ${created} ${created === 1 ? 'ejercicio nuevo' : 'ejercicios nuevos'}` : '';
      toast(`Rutina copiada${extra}`, { action: { label: 'Ver', run: () => { goTab('routines'); openOverlay({ kind: 'routine', id }); } } });
    } catch {
      toast('No se pudo copiar la rutina', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  if (!friend.routines.length) return <Empty title="No tiene rutinas" />;
  return (
    <ul className="space-y-3">
      {friend.routines.map((r) => (
        <li key={r.id} className="rounded-2xl bg-surface p-4">
          <p className="text-lg font-extrabold">{r.name}</p>
          <ul className="mt-2 space-y-1">
            {r.exercises.map((e, i) => {
              const range = reps(e.rep_min, e.rep_max);
              return (
                <li key={i} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 text-dim">{e.exercise.name}</span>
                  <span className="num shrink-0 text-lg">{range ? `${e.target_sets} × ${range}` : `${e.target_sets} series`}</span>
                </li>
              );
            })}
          </ul>
          <Button block className="mt-4" disabled={busy} aria-label={`Copiar ${r.name} a mis rutinas`} onClick={() => void copy(r)}><Copy size={18} />Copiar a mis rutinas</Button>
        </li>
      ))}
    </ul>
  );
}
