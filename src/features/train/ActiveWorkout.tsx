import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { WorkoutSet } from '../../../shared/types';
import { addExerciseToWorkout, discardWorkout, finishWorkout, updateSet } from '../../data/actions';
import { useActiveWorkout, useAllRoutineLines, useExercises, useWorkoutEntries } from '../../data/queries';
import { updateRows } from '../../data/repo';
import { keepAwake, unlockAudio } from '../../lib/alerts';
import { confirmAction, Button, Empty, IconButton } from '../../components/ui';
import { ExercisePicker } from '../../components/ExercisePicker';
import { fmtClock } from '../../lib/format';
import { startRest, stopRest } from '../../lib/rest-timer';
import { toast } from '../../lib/toast';
import { openOverlay } from '../../lib/nav';
import { ExerciseCard } from './ExerciseCard';
import { Settings } from 'lucide-react';

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  return <span className="num text-xl text-dim">{fmtClock((now - since) / 1000)}</span>;
}

export function ActiveWorkout() {
  const workout = useActiveWorkout();
  const entries = useWorkoutEntries(workout?.id);
  const exercises = useExercises({ archived: true });
  const routineLines = useAllRoutineLines();
  const [override, setOverride] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const byId = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  const ordered = (entries ?? []).filter((e) => byId.has(e.entry.exercise_id));

  // La serie activa es la que tocó el usuario o, si no, la primera sin hacer
  const firstPending = ordered.flatMap((e) => e.sets).find((s) => s.completed_at == null)?.id ?? null;
  const activeId = override && ordered.some((e) => e.sets.some((s) => s.id === override)) ? override : firstPending;

  // Pantalla encendida mientras se entrena
  useEffect(() => {
    void keepAwake(true);
    const again = () => { if (document.visibilityState === 'visible') void keepAwake(true); };
    document.addEventListener('visibilitychange', again);
    return () => { document.removeEventListener('visibilitychange', again); void keepAwake(false); };
  }, []);

  // Lleva la serie activa al centro de la pantalla
  useEffect(() => {
    if (!activeId) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => document.getElementById(`set-${activeId}`)?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' }), 60);
    return () => clearTimeout(t);
  }, [activeId]);

  if (!workout || !entries) return null;

  const doneSet = async (set: WorkoutSet) => {
    unlockAudio(); // el sonido del descanso solo se permite tras un toque
    await updateSet(set.id, { completed_at: Date.now() });
    const entry = ordered.find((e) => e.sets.some((s) => s.id === set.id))!;
    const exercise = byId.get(entry.entry.exercise_id)!;
    const index = entry.sets.findIndex((s) => s.id === set.id);

    // En superserie no se descansa hasta cerrar la ronda
    const group = entry.entry.superset_group;
    if (group !== null) {
      const next = ordered.map((e) => e).filter((e) => e.entry.superset_group === group && e.entry.id !== entry.entry.id).map((e) => e.sets[index]).find((s) => s && s.completed_at == null);
      if (next) { setOverride(next.id); return; }
    }
    setOverride(null);
    const full = entry.entry.rest_sec ?? exercise.default_rest_sec;
    startRest(set.set_type === 'warmup' ? Math.min(60, full) : full, exercise.name);
  };

  const toggleSuperset = (entryId: string) => {
    const i = ordered.findIndex((e) => e.entry.id === entryId);
    const me = ordered[i]!.entry;
    if (me.superset_group !== null) {
      const group = me.superset_group;
      const mates = ordered.filter((e) => e.entry.superset_group === group && e.entry.id !== entryId);
      void updateRows('workout_exercises', [me.id, ...(mates.length === 1 ? [mates[0]!.entry.id] : [])], { superset_group: null });
      return;
    }
    const next = ordered[i + 1]?.entry;
    if (!next) { toast('Necesitas otro ejercicio debajo para hacer superserie'); return; }
    const group = next.superset_group ?? Math.max(0, ...ordered.map((e) => e.entry.superset_group ?? 0)) + 1;
    void updateRows('workout_exercises', [me.id, next.id], { superset_group: group });
  };

  const finish = async () => {
    const done = ordered.flatMap((e) => e.sets).filter((s) => s.completed_at != null).length;
    const pending = ordered.flatMap((e) => e.sets).length - done;
    const ok = await confirmAction({
      title: done ? 'Terminar entreno' : 'Terminar sin series hechas',
      text: done ? (pending ? `Se guardan ${done} series. Las ${pending} que no has hecho se descartan.` : `Se guardan ${done} series.`) : 'No hay ninguna serie hecha, así que el entreno se descarta.',
      confirm: done ? 'Terminar' : 'Descartar',
      danger: !done,
    });
    if (!ok) return;
    stopRest();
    const result = await finishWorkout(workout.id);
    toast(result === 'saved' ? 'Entreno guardado' : 'Entreno descartado');
  };

  const discard = async () => {
    const ok = await confirmAction({ title: 'Descartar entreno', text: 'Se borra todo lo anotado en este entreno.', confirm: 'Descartar', danger: true });
    if (!ok) return;
    stopRest();
    const undo = await discardWorkout(workout.id);
    toast('Entreno descartado', { action: { label: 'Deshacer', run: () => void undo() } });
  };

  const groupLabels = new Map<number, string>();
  ordered.forEach((e) => { const g = e.entry.superset_group; if (g !== null && !groupLabels.has(g)) groupLabels.set(g, `Superserie ${String.fromCharCode(64 + groupLabels.size + 1)}`); });

  return (
    <div className="flex h-full flex-col">
      <header className="pt-safe flex items-center gap-2 border-b border-line px-4 pb-2">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-extrabold">{workout.name}</h1>
          <Elapsed since={workout.started_at} />
        </div>
        <IconButton label="Ajustes" onClick={() => openOverlay({ kind: 'settings' })}><Settings size={22} /></IconButton>
        <Button tone="primary" className="min-h-11" onClick={finish}>Terminar</Button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-8 pt-3">
        {!ordered.length && <Empty title="Entreno vacío">Añade tu primer ejercicio para empezar.</Empty>}
        {ordered.map(({ entry, sets }) => {
          const exercise = byId.get(entry.exercise_id)!;
          return (
            <ExerciseCard
              key={entry.id}
              workoutId={workout.id}
              entry={entry}
              sets={sets}
              exercise={exercise}
              plan={workout.routine_id ? routineLines.find((l) => l.routine_id === workout.routine_id && l.exercise_id === exercise.id) : undefined}
              activeId={activeId}
              supersetLabel={entry.superset_group !== null ? groupLabels.get(entry.superset_group) ?? 'Superserie' : null}
              onActivate={setOverride}
              onDoneSet={(s) => void doneSet(s)}
              onToggleSuperset={() => toggleSuperset(entry.id)}
            />
          );
        })}
        <Button block className="min-h-14" onClick={() => setAdding(true)}><Plus size={22} />Añadir ejercicio</Button>
        <Button block tone="ghost" onClick={discard}>Descartar entreno</Button>
      </div>

      {adding && <ExercisePicker exclude={ordered.map((e) => e.entry.exercise_id)} onPick={(ids) => ids.forEach((id) => void addExerciseToWorkout(workout.id, id))} onClose={() => setAdding(false)} />}
    </div>
  );
}
