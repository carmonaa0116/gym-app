import { Dumbbell, Play, Settings } from 'lucide-react';
import { useMemo } from 'react';
import { accessStore } from '../../data/access';
import { loadStarterExercises, startWorkout } from '../../data/actions';
import { useActiveWorkout, useAllRoutineLines, useExercises, useFinishedWorkouts, useRoutines } from '../../data/queries';
import { syncStatus } from '../../data/sync-runner';
import { Button, Empty, IconButton } from '../../components/ui';
import { fmtDay } from '../../lib/format';
import { goTab, openOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';
import { ActiveWorkout } from './ActiveWorkout';

export function TrainScreen() {
  const active = useActiveWorkout();
  if (active === undefined) return null; // leyendo la base local
  if (active) return <ActiveWorkout />;
  return <StartScreen />;
}

function Notice({ title, children, onClick }: { title: string; children: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full rounded-2xl bg-plate-blue/15 p-4 text-left text-plate-blue active:bg-plate-blue/25">
      <span className="block font-extrabold">{title}</span>
      <span className="text-sm">{children}</span>
    </button>
  );
}

function StartScreen() {
  const routines = useRoutines().filter((r) => !r.archived_at);
  const lines = useAllRoutineLines();
  const exercises = useExercises();
  const finished = useFinishedWorkouts();
  const status = syncStatus.use();
  const access = accessStore.use();

  const lastDone = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of finished) if (w.routine_id && !m.has(w.routine_id)) m.set(w.routine_id, w.local_date);
    return m;
  }, [finished]);

  const begin = (routineId?: string) => void startWorkout({ routineId });

  return (
    <div className="flex h-full flex-col">
      <header className="pt-safe flex items-center border-b border-line px-4 pb-2">
        <h1 className="flex-1 text-xl font-extrabold">Entrenar</h1>
        <IconButton label="Ajustes" onClick={() => openOverlay({ kind: 'settings' })}><Settings size={22} /></IconButton>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-8 pt-4">
        {access.kind === 'legacy' && (
          <Notice title="Crea tu cuenta" onClick={() => openOverlay({ kind: 'auth', view: 'claim' })}>Elige usuario y contraseña. Tus entrenos pasan a tu cuenta y no se pierde nada.</Notice>
        )}
        {access.kind === 'account' && status.state === 'auth' && (
          <Notice title="Vuelve a entrar" onClick={() => openOverlay({ kind: 'auth', view: 'login' })}>Tu sesión ha caducado. Puedes seguir entrenando: todo se guarda en este móvil y se subirá al entrar.</Notice>
        )}

        <Button tone="primary" block className="min-h-20 text-2xl" onClick={() => begin()}>
          <Play size={28} fill="currentColor" />Entreno libre
        </Button>

        {routines.length > 0 && <h2 className="px-1 pt-2 text-sm font-bold text-dim">Tus rutinas</h2>}
        <ul className="space-y-3">
          {routines.map((r) => {
            const count = lines.filter((l) => l.routine_id === r.id).length;
            const when = lastDone.get(r.id);
            return (
              <li key={r.id}>
                <button onClick={() => begin(r.id)} className="flex min-h-20 w-full items-center gap-3 rounded-2xl bg-surface p-4 text-left active:bg-raised">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xl font-extrabold">{r.name}</span>
                    <span className="block text-sm text-dim">{count} ejercicios · {when ? `última vez ${fmtDay(when)}` : 'sin hacer todavía'}</span>
                  </span>
                  <span className="grid size-12 place-items-center rounded-full bg-plate-yellow text-black"><Play size={22} fill="currentColor" /></span>
                </button>
              </li>
            );
          })}
        </ul>

        {!routines.length && (
          <Empty title="Aún no tienes rutinas">
            {exercises.length ? (
              <Button className="mt-2" onClick={() => goTab('routines')}>Crear una rutina</Button>
            ) : (
              <>
                <p>Empieza cargando ejercicios básicos o crea los tuyos.</p>
                <Button
                  tone="primary"
                  className="mt-4"
                  onClick={async () => { const n = await loadStarterExercises(); toast(`${n} ejercicios añadidos`); }}
                ><Dumbbell size={20} />Cargar ejercicios básicos</Button>
              </>
            )}
          </Empty>
        )}
      </div>
    </div>
  );
}
