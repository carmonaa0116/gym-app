import { ArrowDown, ArrowUp, Link2, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { saveRoutine, type RoutineInput } from '../../data/actions';
import { useExercises, useRoutineLines, useRoutines } from '../../data/queries';
import { Button, cx, Field, inputClass, NumberInput, Page } from '../../components/ui';
import { ExercisePicker } from '../../components/ExercisePicker';
import { closeOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';

type Line = RoutineInput['exercises'][number];
const blank = (exercise_id: string): Line => ({ exercise_id, target_sets: 3, rep_min: 8, rep_max: 12, target_rir: null, rest_sec: null, superset_group: null, notes: null });

export function RoutineEditor({ id }: { id?: string }) {
  const routines = useRoutines();
  const saved = useRoutineLines(id);
  const exercises = useExercises({ archived: true });
  const [ready, setReady] = useState(!id);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [picking, setPicking] = useState(false);

  const routine = routines.find((r) => r.id === id);
  useEffect(() => {
    if (ready || !routine) return;
    setName(routine.name);
    setNotes(routine.notes ?? '');
    setLines(saved.map(({ id: _i, routine_id: _r, position: _p, updated_at: _u, synced_at: _s, deleted_at: _d, ...l }) => l));
    setReady(true);
  }, [routine, saved, ready]);

  if (!ready) return <Page title="Rutina" onBack={closeOverlay}><div /></Page>;

  const nameOf = (exerciseId: string) => exercises.find((e) => e.id === exerciseId)?.name ?? 'Ejercicio';
  const patch = (i: number, change: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));
  const move = (i: number, d: -1 | 1) => setLines((ls) => { const next = [...ls]; const [x] = next.splice(i, 1); next.splice(i + d, 0, x!); return next; });
  const remove = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));

  const toggleLink = (i: number) => {
    setLines((ls) => {
      const me = ls[i]!;
      const next = ls[i + 1];
      if (!next) return ls;
      if (me.superset_group !== null && me.superset_group === next.superset_group) {
        // Separar: la línea se queda sola y, si el grupo se queda con una, también se limpia
        const g = me.superset_group;
        return ls.map((l, j) => (j === i ? { ...l, superset_group: null } : l)).map((l, _j, all) => (l.superset_group === g && all.filter((x) => x.superset_group === g).length === 1 ? { ...l, superset_group: null } : l));
      }
      const group = me.superset_group ?? next.superset_group ?? Math.max(0, ...ls.map((l) => l.superset_group ?? 0)) + 1;
      return ls.map((l, j) => (j === i || j === i + 1 ? { ...l, superset_group: group } : l));
    });
  };

  const save = async () => {
    if (!name.trim()) { toast('Ponle un nombre a la rutina', { tone: 'error' }); return; }
    if (!lines.length) { toast('Añade al menos un ejercicio', { tone: 'error' }); return; }
    await saveRoutine({ id, name, notes: notes.trim() || null, exercises: lines });
    toast('Rutina guardada');
    closeOverlay();
  };

  return (
    <Page title={id ? 'Editar rutina' : 'Nueva rutina'} onBack={closeOverlay}>
      <div className="space-y-5 px-4 pb-12 pt-5">
        <Field label="Nombre">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Empuje, Pierna…" />
        </Field>

        <ul className="space-y-3">
          {lines.map((l, i) => {
            const linked = l.superset_group !== null && l.superset_group === lines[i + 1]?.superset_group;
            const inGroup = l.superset_group !== null;
            return (
              <li key={`${l.exercise_id}-${i}`}>
                <div className={cx('rounded-2xl bg-surface p-3', inGroup && 'border-l-4 border-plate-blue')}>
                  <div className="flex items-center gap-1">
                    <h3 className="min-w-0 flex-1 truncate text-lg font-extrabold">{nameOf(l.exercise_id)}</h3>
                    <button aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)} className="grid size-11 place-items-center rounded-full text-dim disabled:opacity-25 active:bg-raised"><ArrowUp size={20} /></button>
                    <button aria-label="Bajar" disabled={i === lines.length - 1} onClick={() => move(i, 1)} className="grid size-11 place-items-center rounded-full text-dim disabled:opacity-25 active:bg-raised"><ArrowDown size={20} /></button>
                    <button aria-label={`Quitar ${nameOf(l.exercise_id)}`} onClick={() => remove(i)} className="grid size-11 place-items-center rounded-full text-plate-red active:bg-raised"><Trash2 size={20} /></button>
                  </div>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    <Field label="Series"><NumberInput label="Series" value={l.target_sets} onChange={(v) => patch(i, { target_sets: v && v > 0 ? Math.round(v) : 1 })} /></Field>
                    <Field label="Reps de"><NumberInput label="Repeticiones mínimas" value={l.rep_min} onChange={(v) => patch(i, { rep_min: v })} /></Field>
                    <Field label="a"><NumberInput label="Repeticiones máximas" value={l.rep_max} onChange={(v) => patch(i, { rep_max: v })} /></Field>
                    <Field label="RIR"><NumberInput label="RIR objetivo" value={l.target_rir} onChange={(v) => patch(i, { target_rir: v })} /></Field>
                  </div>
                  <div className="mt-2">
                    <Field label="Descanso (vacío = el del ejercicio)"><NumberInput label="Descanso" unit="s" value={l.rest_sec} onChange={(v) => patch(i, { rest_sec: v })} /></Field>
                  </div>
                </div>
                {i < lines.length - 1 && (
                  <button onClick={() => toggleLink(i)} aria-pressed={linked}
                    className={cx('mx-auto mt-1 flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-bold', linked ? 'bg-plate-blue/20 text-plate-blue' : 'text-faint active:text-ink')}>
                    <Link2 size={16} />{linked ? 'En superserie con el siguiente' : 'Unir en superserie con el siguiente'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>

        <Button block className="min-h-14" onClick={() => setPicking(true)}><Plus size={22} />Añadir ejercicio</Button>

        <Field label="Notas (opcional)">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={cx(inputClass, 'py-3')} />
        </Field>

        <Button tone="primary" block className="min-h-14 text-lg" onClick={() => void save()}>Guardar rutina</Button>
      </div>
      {picking && <ExercisePicker exclude={lines.map((l) => l.exercise_id)} onPick={(ids) => setLines((ls) => [...ls, ...ids.map(blank)])} onClose={() => setPicking(false)} />}
    </Page>
  );
}
