import { Check, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useExercises, useMuscles } from '../data/queries';
import { openOverlay } from '../lib/nav';
import { Button, cx, inputClass, Sheet } from './ui';

/** Elegir uno o varios ejercicios, con buscador. */
export function ExercisePicker({ title = 'Añadir ejercicio', exclude = [], confirmLabel = 'Añadir', single, onPick, onClose }: { title?: string; single?: boolean; exclude?: string[]; confirmLabel?: string; onPick: (ids: string[]) => void; onClose: () => void }) {
  const exercises = useExercises();
  const muscles = useMuscles();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);

  const muscleName = useMemo(() => new Map(muscles.map((m) => [m.id, m.name])), [muscles]);
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const visible = exercises.filter((e) => !exclude.includes(e.id) && (norm(e.name).includes(norm(query)) || norm(muscleName.get(e.primary_muscle) ?? '').includes(norm(query))));
  const toggle = (id: string) => (single ? (onPick([id]), onClose()) : setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])));

  return (
    <Sheet title={title} onClose={onClose} tall>
      <div className="flex h-full flex-col gap-3">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
          <input aria-label="Buscar ejercicio" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre o músculo" className={cx(inputClass, 'pl-11')} />
        </div>
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {visible.map((e) => (
            <li key={e.id}>
              <button onClick={() => toggle(e.id)} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left active:bg-raised">
                <span className={cx('grid size-6 shrink-0 place-items-center rounded-md border-2', chosen.includes(e.id) ? 'border-plate-yellow bg-plate-yellow text-black' : 'border-faint')}>
                  {chosen.includes(e.id) && <Check size={16} strokeWidth={4} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{e.name}</span>
                  <span className="block text-sm text-dim">{muscleName.get(e.primary_muscle) ?? e.primary_muscle}</span>
                </span>
              </button>
            </li>
          ))}
          {!visible.length && (
            <li className="px-3 py-10 text-center text-dim">
              {exercises.length ? 'Ningún ejercicio coincide.' : 'Todavía no tienes ejercicios.'}
              <Button className="mt-4" onClick={() => { onClose(); openOverlay({ kind: 'exercise' }); }}>Crear ejercicio</Button>
            </li>
          )}
        </ul>
        {!single && <Button tone="primary" block disabled={!chosen.length} onClick={() => { onPick(chosen); onClose(); }}>
          {chosen.length ? `${confirmLabel} (${chosen.length})` : confirmLabel}
        </Button>}
      </div>
    </Sheet>
  );
}
