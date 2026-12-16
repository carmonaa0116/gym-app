import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Exercise, WorkoutSet } from '../../../shared/types';
import { discardWorkout, removeSet, repeatWorkout, unremoveSet, updateSet, updateWorkout } from '../../data/actions';
import { useExercises, useWorkout, useWorkoutEntries } from '../../data/queries';
import { Button, confirmAction, Field, inputClass, NumberInput, Page, Sheet, Stepper } from '../../components/ui';
import { fmtDay, fmtDuration, fmtNum } from '../../lib/format';
import { closeOverlay, goTab } from '../../lib/nav';
import { toast } from '../../lib/toast';
import { describeSet } from '../train/ExerciseCard';
import { SET_TYPES } from '../train/SetEditor';
import { cx } from '../../components/ui';

export function WorkoutDetail({ id }: { id: string }) {
  const workout = useWorkout(id);
  const entries = useWorkoutEntries(id);
  const exercises = useExercises({ archived: true });
  const [editing, setEditing] = useState<{ set: WorkoutSet; exercise: Exercise } | null>(null);

  if (!workout || !entries) return <Page title="Entreno" onBack={closeOverlay}><div /></Page>;
  if (workout.deleted_at) return <Page title="Entreno" onBack={closeOverlay}><p className="p-6 text-dim">Este entreno se ha borrado.</p></Page>;

  const remove = async () => {
    if (!(await confirmAction({ title: 'Borrar entreno', text: 'Desaparece del historial y de tus estadísticas.', confirm: 'Borrar', danger: true }))) return;
    const undo = await discardWorkout(id);
    closeOverlay();
    toast('Entreno borrado', { action: { label: 'Deshacer', run: () => void undo() } });
  };

  const repeat = async () => {
    const newId = await repeatWorkout(id);
    if (newId) { goTab('train'); toast('Entreno empezado con lo de la última vez'); }
  };

  return (
    <Page title={fmtDay(workout.local_date)} onBack={closeOverlay}>
      <div className="space-y-5 px-4 pb-12 pt-5">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nombre">
            <input value={workout.name} onChange={(e) => void updateWorkout(id, { name: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Peso corporal ese día">
            <NumberInput label="Peso corporal" unit="kg" value={workout.bodyweight_kg} onChange={(v) => void updateWorkout(id, { bodyweight_kg: v })} />
          </Field>
        </div>
        <p className="text-sm text-dim">Duración {fmtDuration(workout.ended_at ? (workout.ended_at - workout.started_at) / 1000 : null)}</p>

        {entries.map(({ entry, sets }) => {
          const exercise = exercises.find((e) => e.id === entry.exercise_id);
          if (!exercise) return null;
          let n = 0;
          return (
            <section key={entry.id} aria-label={exercise.name} className="rounded-2xl bg-surface p-3">
              <h2 className="px-1 pb-2 text-lg font-extrabold">{exercise.name}</h2>
              <ul className="space-y-1.5">
                {sets.map((s) => {
                  const label = s.set_type === 'warmup' ? 'C' : String(++n);
                  return (
                    <li key={s.id}>
                      <button onClick={() => setEditing({ set: s, exercise })} aria-label={`Editar serie ${label}`} className={cx('flex min-h-12 w-full items-center gap-3 rounded-xl bg-raised px-3 text-left', s.completed_at == null && 'opacity-50')}>
                        <span className="num grid size-8 place-items-center rounded-lg bg-line text-lg text-dim">{label}</span>
                        <span className="num flex-1 text-xl">{describeSet(exercise, s)}</span>
                        {s.set_type !== 'working' && <span className="rounded-md bg-line px-2 py-0.5 text-xs font-bold text-dim">{SET_TYPES.find((t) => t.value === s.set_type)?.short}</span>}
                        {s.rir !== null && <span className="text-sm text-dim">RIR {fmtNum(s.rir, 0)}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}

        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => void repeat()}><Copy size={18} />Repetir</Button>
          <Button tone="danger" onClick={() => void remove()}><Trash2 size={18} />Borrar</Button>
        </div>
      </div>

      {editing && <HistorySetSheet key={editing.set.id} initial={editing.set} exercise={editing.exercise} onClose={() => setEditing(null)} />}
    </Page>
  );
}

/** Corregir una serie ya guardada */
function HistorySetSheet({ initial, exercise, onClose }: { initial: WorkoutSet; exercise: Exercise; onClose: () => void }) {
  const [set, setSet] = useState(initial);
  const change = (patch: Partial<WorkoutSet>) => { setSet((s) => ({ ...s, ...patch })); void updateSet(initial.id, patch); };
  const timed = exercise.tracking_type === 'time';
  return (
    <Sheet title={exercise.name} onClose={onClose}>
      <div className="space-y-4 pt-2">
        {timed ? (
          <Stepper big label="Segundos" unit="segundos" value={set.duration_sec} step={5} onChange={(v) => change({ duration_sec: v })} />
        ) : (
          <>
            {exercise.tracking_type === 'weight_reps' && <Stepper big label="Peso" unit="kg" value={set.weight_kg} step={exercise.weight_step} onChange={(v) => change({ weight_kg: v })} />}
            <Stepper big label="Repeticiones" unit="repeticiones" value={set.reps} step={1} onChange={(v) => change({ reps: v })} />
            {exercise.tracking_type === 'bodyweight_reps' && <Stepper label="Lastre" unit="kg extra" value={set.weight_kg ?? 0} step={exercise.weight_step} onChange={(v) => change({ weight_kg: v === 0 ? null : v })} />}
          </>
        )}
        <div className="flex gap-1" role="radiogroup" aria-label="Tipo de serie">
          {SET_TYPES.map((t) => (
            <button key={t.value} role="radio" aria-checked={set.set_type === t.value} onClick={() => change({ set_type: t.value })}
              className={cx('min-h-11 flex-1 rounded-lg text-sm font-bold', set.set_type === t.value ? 'bg-ink text-black' : 'bg-raised text-dim')}>{t.short}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Button tone="danger" onClick={async () => {
            await removeSet(initial.id);
            onClose();
            toast('Serie borrada', { action: { label: 'Deshacer', run: () => void unremoveSet(initial.id) } });
          }}>Borrar serie</Button>
          <Button tone="primary" onClick={onClose}>Listo</Button>
        </div>
      </div>
    </Sheet>
  );
}
