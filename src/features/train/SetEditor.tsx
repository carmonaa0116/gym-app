import { Check, RotateCcw, Trash2 } from 'lucide-react';
import type { Exercise, SetType, WorkoutSet } from '../../../shared/types';
import { Button, cx, Stepper } from '../../components/ui';

export const SET_TYPES: { value: SetType; label: string; short: string }[] = [
  { value: 'warmup', label: 'Calentamiento', short: 'Cal.' },
  { value: 'working', label: 'Efectiva', short: 'Efec.' },
  { value: 'drop', label: 'Drop set', short: 'Drop' },
  { value: 'failure', label: 'Al fallo', short: 'Fallo' },
];

/** La serie que se está haciendo: números grandes, + y − a pulgar, HECHO enorme. */
export function SetEditor({ exercise, set, number, onChange, onDone, onUndo, onRemove }: {
  exercise: Exercise;
  set: WorkoutSet;
  number: string;
  onChange: (patch: Partial<WorkoutSet>) => void;
  onDone: () => void;
  onUndo: () => void;
  onRemove: () => void;
}) {
  const done = set.completed_at != null;
  const timed = exercise.tracking_type === 'time';
  const bodyweight = exercise.tracking_type === 'bodyweight_reps';

  return (
    <div id={`set-${set.id}`} className="space-y-4 rounded-2xl border border-plate-yellow/60 bg-raised p-4">
      <div className="flex items-center gap-2">
        <span className="num grid h-8 min-w-8 place-items-center rounded-lg bg-plate-yellow px-1.5 text-lg text-black">{number}</span>
        <span className="flex-1 text-sm font-semibold text-dim">{done ? 'Serie hecha' : 'Serie en curso'}</span>
        <button aria-label="Borrar serie" onClick={onRemove} className="grid size-10 shrink-0 place-items-center rounded-lg text-faint active:text-plate-red"><Trash2 size={18} /></button>
      </div>
      <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Tipo de serie">
        {SET_TYPES.map((t) => (
          <button
            key={t.value}
            role="radio"
            aria-checked={set.set_type === t.value}
            onClick={() => onChange({ set_type: t.value })}
            className={cx('min-h-10 rounded-lg text-sm font-bold', set.set_type === t.value ? 'bg-ink text-black' : 'bg-surface text-dim')}
          >
            {t.short}
          </button>
        ))}
      </div>

      {timed ? (
        <Stepper big label="Segundos" unit="segundos" value={set.duration_sec} step={5} from={30} onChange={(v) => onChange({ duration_sec: v })} />
      ) : (
        <div className="space-y-3">
          {!bodyweight && (
            <Stepper big label="Peso" unit="kg" value={set.weight_kg} step={exercise.weight_step} from={exercise.bar_weight ?? 0} onChange={(v) => onChange({ weight_kg: v })} />
          )}
          <Stepper big label="Repeticiones" unit="repeticiones" value={set.reps} step={1} from={8} onChange={(v) => onChange({ reps: v })} />
          {bodyweight && (
            <Stepper label="Lastre" unit="kg extra (0 = solo tu peso)" value={set.weight_kg ?? 0} step={exercise.weight_step} onChange={(v) => onChange({ weight_kg: v === 0 ? null : v })} />
          )}
        </div>
      )}

      {!timed && (
        <div>
          <span className="mb-1 block text-sm font-semibold text-dim">Repeticiones en reserva (RIR)</span>
          <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Repeticiones en reserva (RIR)">
            {[0, 1, 2, 3, 4].map((n) => (
              <button key={n} role="radio" aria-checked={set.rir === n} onClick={() => onChange({ rir: set.rir === n ? null : n })}
                className={cx('num min-h-11 rounded-lg text-xl', set.rir === n ? 'bg-plate-blue text-black' : 'bg-surface text-dim')}>{n}</button>
            ))}
          </div>
        </div>
      )}

      {done ? (
        <div className="grid grid-cols-[auto_1fr] gap-3">
          <Button onClick={onUndo} aria-label="Marcar como no hecha"><RotateCcw size={20} />Deshacer</Button>
          <Button tone="primary" className="min-h-14 text-lg" onClick={onDone}><Check size={24} strokeWidth={3} />Guardado</Button>
        </div>
      ) : (
        <Button tone="primary" block className="min-h-16 text-2xl" onClick={onDone}><Check size={28} strokeWidth={3.5} />HECHO</Button>
      )}
    </div>
  );
}
