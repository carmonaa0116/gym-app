import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Flame, MoreHorizontal, Plus, Repeat, Scale, SkipForward, Trash2, Link2 } from 'lucide-react';
import { useState } from 'react';
import type { Exercise, RoutineExercise, WorkoutExercise, WorkoutSet } from '../../../shared/types';
import { addSet, addWarmups, lastSession, moveToEnd, removeEntry, removeSet, swapExercise, unremoveSet, updateSet } from '../../data/actions';
import { Button, cx, Sheet } from '../../components/ui';
import { ExercisePicker } from '../../components/ExercisePicker';
import { fmtDay, fmtNum } from '../../lib/format';
import { toast } from '../../lib/toast';
import { suggestNext, warmupSets } from '../../lib/training';
import { PlateSheet } from './PlateSheet';
import { SET_TYPES, SetEditor } from './SetEditor';

/** "80 kg × 8" · "12 reps + 10 kg" · "45 s" */
export function describeSet(exercise: Pick<Exercise, 'tracking_type'>, s: Pick<WorkoutSet, 'weight_kg' | 'reps' | 'duration_sec'>): string {
  if (exercise.tracking_type === 'time') return `${fmtNum(s.duration_sec, 0)} s`;
  if (exercise.tracking_type === 'bodyweight_reps') return `${fmtNum(s.reps, 0)} reps${s.weight_kg ? ` ${s.weight_kg > 0 ? '+' : '−'} ${fmtNum(Math.abs(s.weight_kg))} kg` : ''}`;
  return `${s.weight_kg === null ? '0' : fmtNum(s.weight_kg)} kg × ${s.reps === null ? '0' : fmtNum(s.reps, 0)}`;
}

export function ExerciseCard({ workoutId, entry, sets, exercise, plan, activeId, supersetLabel, onActivate, onDoneSet, onToggleSuperset }: {
  workoutId: string;
  entry: WorkoutExercise;
  sets: WorkoutSet[];
  exercise: Exercise;
  plan?: RoutineExercise;
  activeId: string | null;
  supersetLabel: string | null;
  onActivate: (id: string | null) => void;
  onDoneSet: (set: WorkoutSet) => void;
  onToggleSuperset: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [plates, setPlates] = useState(false);
  const [swap, setSwap] = useState(false);
  const last = useLiveQuery(() => lastSession(exercise.id, workoutId), [exercise.id, workoutId]);

  const suggestion = last ? suggestNext(last.sets, { repMin: plan?.rep_min, repMax: plan?.rep_max, step: exercise.weight_step }) : null;
  const working = sets.filter((s) => s.set_type !== 'warmup');
  const pending = working.filter((s) => s.completed_at == null);
  const active = sets.find((s) => s.id === activeId);
  const numbers = new Map<string, string>();
  let n = 0;
  sets.forEach((s) => numbers.set(s.id, s.set_type === 'warmup' ? 'C' : String(++n)));
  const timed = exercise.tracking_type === 'time';

  const applySuggestion = async () => {
    if (!suggestion || !pending.length) return;
    await Promise.all(pending.map((s) => updateSet(s.id, timed ? {} : { weight_kg: suggestion.weight_kg, reps: suggestion.reps })));
    toast(`Series pendientes: ${fmtNum(suggestion.weight_kg)} kg × ${suggestion.reps}`);
  };

  const remove = async (s: WorkoutSet) => {
    await removeSet(s.id);
    onActivate(null);
    toast('Serie borrada', { action: { label: 'Deshacer', run: () => void unremoveSet(s.id) } });
  };

  const close = () => setMenu(false);
  const menuItem = (icon: React.ReactNode, label: string, run: () => void, danger = false) => (
    <button key={label} onClick={() => { close(); run(); }} className={cx('flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left font-bold active:bg-raised', danger && 'text-plate-red')}>{icon}{label}</button>
  );

  const workingKg = Math.max(0, ...working.map((s) => s.weight_kg ?? 0));
  const activeKg = active?.weight_kg ?? pending[0]?.weight_kg ?? workingKg;

  return (
    <section aria-label={exercise.name} className={cx('rounded-3xl bg-surface p-4', supersetLabel && 'border-l-4 border-plate-blue')}>
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {supersetLabel && <p className="text-xs font-bold text-plate-blue">{supersetLabel}</p>}
          <h2 className="text-xl font-extrabold leading-tight">{exercise.name}</h2>
          {last ? (
            <p className="mt-1 text-sm text-dim">
              <span className="font-semibold text-ink">Última vez</span> ({fmtDay(last.date)}): {last.sets.map((s) => (exercise.tracking_type === 'time' ? `${fmtNum(s.duration_sec, 0)} s` : exercise.tracking_type === 'bodyweight_reps' ? `${fmtNum(s.reps, 0)}` : `${fmtNum(s.weight_kg)} × ${fmtNum(s.reps, 0)}`)).join(' · ')}
            </p>
          ) : (
            <p className="mt-1 text-sm text-faint">Primera vez que haces este ejercicio</p>
          )}
          {plan && (plan.rep_min || plan.target_rir !== null) && (
            <p className="mt-0.5 text-sm text-faint">
              Objetivo: {plan.target_sets} series{plan.rep_min && plan.rep_max ? ` de ${plan.rep_min}-${plan.rep_max}` : ''}{plan.target_rir !== null ? ` · RIR ${plan.target_rir}` : ''}
            </p>
          )}
        </div>
        <button aria-label={`Opciones de ${exercise.name}`} onClick={() => setMenu(true)} className="grid size-11 shrink-0 place-items-center rounded-full text-dim active:bg-raised"><MoreHorizontal size={24} /></button>
      </header>

      {suggestion && pending.length > 0 && !timed && (
        <button onClick={applySuggestion} className="mt-3 flex min-h-12 w-full items-center gap-2 rounded-xl bg-plate-blue/15 px-3 text-left text-plate-blue active:bg-plate-blue/25">
          <Flame size={18} />
          <span className="flex-1 font-bold">
            {suggestion.kind === 'increase' ? 'Sube' : 'Repite'}: {fmtNum(suggestion.weight_kg)} kg × {suggestion.reps}
          </span>
          <span className="text-sm font-semibold">Aplicar</span>
        </button>
      )}

      <ol className="mt-3 space-y-2">
        {sets.map((s) => {
          const done = s.completed_at != null;
          if (s.id === activeId) {
            return (
              <li key={s.id}>
                <SetEditor
                  exercise={exercise}
                  set={s}
                  number={numbers.get(s.id)!}
                  onChange={(patch) => void updateSet(s.id, patch)}
                  onDone={() => (done ? onActivate(null) : onDoneSet(s))}
                  onUndo={() => void updateSet(s.id, { completed_at: null })}
                  onRemove={() => void remove(s)}
                />
              </li>
            );
          }
          return (
            <li key={s.id}>
              <button
                onClick={() => onActivate(s.id)}
                aria-label={`Serie ${numbers.get(s.id)}: ${describeSet(exercise, s)}${done ? ', hecha' : ''}`}
                className={cx('flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left', done ? 'bg-plate-green/12' : 'bg-raised')}
              >
                <span className={cx('num grid size-8 shrink-0 place-items-center rounded-lg text-lg', done ? 'bg-plate-green text-black' : 'bg-line text-dim')}>
                  {done ? <Check size={18} strokeWidth={4} /> : numbers.get(s.id)}
                </span>
                <span className={cx('num flex-1 text-2xl', !done && 'text-ink')}>{describeSet(exercise, s)}</span>
                {s.set_type !== 'working' && <span className="rounded-md bg-line px-2 py-0.5 text-xs font-bold text-dim">{SET_TYPES.find((t) => t.value === s.set_type)?.short}</span>}
                {s.rir !== null && <span className="text-sm font-semibold text-dim">RIR {s.rir}</span>}
              </button>
            </li>
          );
        })}
      </ol>

      <Button className="mt-3 w-full" onClick={() => void addSet(entry.id).then(() => undefined)}><Plus size={20} />Añadir serie</Button>

      {menu && (
        <Sheet title={exercise.name} onClose={close}>
          <div className="space-y-1">
            {!timed && workingKg > 0 && menuItem(<Flame size={22} />, 'Añadir calentamiento', async () => {
              const w = warmupSets(workingKg, exercise.weight_step);
              if (w.length) await addWarmups(entry.id, w); else toast('El peso es muy bajo para calentar');
            })}
            {exercise.bar_weight !== null && menuItem(<Scale size={22} />, 'Ver discos', () => setPlates(true))}
            {menuItem(<Repeat size={22} />, 'Cambiar por otro ejercicio', () => setSwap(true))}
            {menuItem(<SkipForward size={22} />, 'Hacer más tarde', () => void moveToEnd(workoutId, entry.id))}
            {menuItem(<Link2 size={22} />, entry.superset_group === null ? 'Hacer en superserie con el siguiente' : 'Quitar de la superserie', onToggleSuperset)}
            {menuItem(<Trash2 size={22} />, 'Quitar del entreno', async () => {
              const undo = await removeEntry(entry.id);
              toast(`${exercise.name} quitado`, { action: { label: 'Deshacer', run: () => void undo() } });
            }, true)}
          </div>
        </Sheet>
      )}
      {plates && exercise.bar_weight !== null && <PlateSheet total={activeKg} bar={exercise.bar_weight} onClose={() => setPlates(false)} />}
      {swap && <ExercisePicker single title="Cambiar por" exclude={[exercise.id]} onPick={([id]) => id && void swapExercise(entry.id, id)} onClose={() => setSwap(false)} />}
    </section>
  );
}
