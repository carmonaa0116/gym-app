import { Copy, Archive, ArchiveRestore, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { duplicateRoutine, loadStarterExercises, setRoutineArchived } from '../../data/actions';
import { useAllRoutineLines, useExercises, useMuscles, useRoutines } from '../../data/queries';
import { Button, cx, Empty, IconButton, inputClass, Segmented } from '../../components/ui';
import { openOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';

export function RoutinesScreen() {
  const [view, setView] = useState<'routines' | 'exercises'>('routines');
  return (
    <div className="flex h-full flex-col">
      <header className="pt-safe flex items-center gap-2 border-b border-line px-4 pb-2">
        <h1 className="flex-1 text-xl font-extrabold">{view === 'routines' ? 'Rutinas' : 'Ejercicios'}</h1>
        <IconButton label={view === 'routines' ? 'Nueva rutina' : 'Nuevo ejercicio'} onClick={() => openOverlay(view === 'routines' ? { kind: 'routine' } : { kind: 'exercise' })} className="bg-plate-yellow text-black active:bg-plate-yellow/80 active:text-black">
          <Plus size={24} strokeWidth={3} />
        </IconButton>
      </header>
      <div className="px-3 pt-3">
        <Segmented label="Ver" value={view} onChange={setView} options={[{ value: 'routines', label: 'Rutinas' }, { value: 'exercises', label: 'Ejercicios' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8 pt-3">{view === 'routines' ? <RoutineList /> : <ExerciseList />}</div>
    </div>
  );
}

function RoutineList() {
  const routines = useRoutines();
  const lines = useAllRoutineLines();
  const exercises = useExercises({ archived: true });
  const [showArchived, setShowArchived] = useState(false);
  const active = routines.filter((r) => !r.archived_at);
  const archived = routines.filter((r) => r.archived_at);

  const card = (r: (typeof routines)[number]) => {
    const own = lines.filter((l) => l.routine_id === r.id).sort((a, b) => a.position - b.position);
    const names = own.slice(0, 3).map((l) => exercises.find((e) => e.id === l.exercise_id)?.name).filter(Boolean).join(', ');
    return (
      <li key={r.id} className="flex items-center gap-1 rounded-2xl bg-surface pr-1">
        <button onClick={() => openOverlay({ kind: 'routine', id: r.id })} className="min-h-20 min-w-0 flex-1 p-4 text-left">
          <span className="block truncate text-lg font-extrabold">{r.name}</span>
          <span className="block truncate text-sm text-dim">{own.length} ejercicios{names ? ` · ${names}${own.length > 3 ? '…' : ''}` : ''}</span>
        </button>
        <IconButton label={`Duplicar ${r.name}`} onClick={async () => { await duplicateRoutine(r.id); toast('Rutina duplicada'); }}><Copy size={20} /></IconButton>
        <IconButton label={r.archived_at ? `Recuperar ${r.name}` : `Archivar ${r.name}`} onClick={async () => {
          await setRoutineArchived(r.id, !r.archived_at);
          toast(r.archived_at ? 'Rutina recuperada' : 'Rutina archivada', { action: { label: 'Deshacer', run: () => void setRoutineArchived(r.id, !!r.archived_at) } });
        }}>{r.archived_at ? <ArchiveRestore size={20} /> : <Archive size={20} />}</IconButton>
      </li>
    );
  };

  return (
    <div className="space-y-3">
      {!active.length && <Empty title="Sin rutinas">Una rutina es una lista de ejercicios con sus series y repeticiones objetivo.<br /><Button tone="primary" className="mt-4" onClick={() => openOverlay({ kind: 'routine' })}>Crear rutina</Button></Empty>}
      <ul className="space-y-2">{active.map(card)}</ul>
      {archived.length > 0 && (
        <>
          <button onClick={() => setShowArchived((v) => !v)} className="min-h-12 w-full text-left text-sm font-bold text-dim">{showArchived ? 'Ocultar' : 'Ver'} archivadas ({archived.length})</button>
          {showArchived && <ul className="space-y-2 opacity-70">{archived.map(card)}</ul>}
        </>
      )}
    </div>
  );
}

function ExerciseList() {
  const all = useExercises({ archived: true });
  const muscles = useMuscles();
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const visible = all.filter((e) => (showArchived || !e.archived_at) && norm(e.name).includes(norm(query)));
  const groups = useMemo(() => muscles.map((m) => ({ muscle: m, items: visible.filter((e) => e.primary_muscle === m.id) })).filter((g) => g.items.length), [muscles, visible]);
  const hiddenCount = all.filter((e) => e.archived_at).length;

  if (!all.length) {
    return (
      <Empty title="Sin ejercicios">
        Crea los tuyos o empieza con una lista de ejercicios básicos que luego puedes editar.
        <div className="mt-4 flex flex-col gap-2">
          <Button tone="primary" onClick={async () => toast(`${await loadStarterExercises()} ejercicios añadidos`)}>Cargar ejercicios básicos</Button>
          <Button onClick={() => openOverlay({ kind: 'exercise' })}>Crear ejercicio</Button>
        </div>
      </Empty>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input aria-label="Buscar ejercicio" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar" className={cx(inputClass, 'pl-11')} />
      </div>
      {groups.map(({ muscle, items }) => (
        <section key={muscle.id} aria-label={muscle.name}>
          <h2 className="mb-1 px-1 text-sm font-bold text-dim">{muscle.name}</h2>
          <ul className="space-y-1.5">
            {items.map((e) => (
              <li key={e.id}>
                <button onClick={() => openOverlay({ kind: 'exercise', id: e.id })} className={cx('flex min-h-14 w-full items-center gap-3 rounded-xl bg-surface px-4 text-left active:bg-raised', !!e.archived_at && 'opacity-60')}>
                  <span className="min-w-0 flex-1 truncate font-bold">{e.name}</span>
                  <span className="text-sm text-dim">{e.tracking_type === 'time' ? 'tiempo' : e.tracking_type === 'bodyweight_reps' ? 'tu peso' : e.bar_weight ? 'barra' : ''}{e.archived_at ? ' · archivado' : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p className="py-8 text-center text-dim">Ningún ejercicio coincide.</p>}
      {hiddenCount > 0 && <button onClick={() => setShowArchived((v) => !v)} className="min-h-12 w-full text-left text-sm font-bold text-dim">{showArchived ? 'Ocultar' : 'Ver'} archivados ({hiddenCount})</button>}
    </div>
  );
}
