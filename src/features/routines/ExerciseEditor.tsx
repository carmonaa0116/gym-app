import { useEffect, useState } from 'react';
import type { SecondaryMuscle, TrackingType } from '../../../shared/types';
import { saveExercise, setExerciseArchived } from '../../data/actions';
import { useExercise, useMuscles, useSetting } from '../../data/queries';
import { Button, Check_, cx, Field, inputClass, NumberInput, Page, Segmented } from '../../components/ui';
import { DEFAULT_REST } from '../../lib/training';
import { closeOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';

const TRACKING: { value: TrackingType; label: string }[] = [
  { value: 'weight_reps', label: 'Peso y reps' },
  { value: 'bodyweight_reps', label: 'Tu peso' },
  { value: 'time', label: 'Tiempo' },
];

export function ExerciseEditor({ id }: { id?: string }) {
  const existing = useExercise(id);
  const muscles = useMuscles();
  const [ready, setReady] = useState(!id);
  const [name, setName] = useState('');
  const [primary, setPrimary] = useState('chest');
  const [secondary, setSecondary] = useState<SecondaryMuscle[]>([]);
  const [tracking, setTracking] = useState<TrackingType>('weight_reps');
  const [step, setStep] = useState<number | null>(2.5);
  const [bar, setBar] = useState<number | null>(null);
  const [usesBar, setUsesBar] = useState(false);
  // undefined = sin tocar: vale el descanso por defecto de Ajustes
  const [typedRest, setRest] = useState<number | null | undefined>(undefined);
  const defaultRest = useSetting('default_rest_sec', DEFAULT_REST);
  const rest = typedRest === undefined ? defaultRest : typedRest;
  const [bwPct, setBwPct] = useState<number | null>(1);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!existing || ready) return;
    setName(existing.name); setPrimary(existing.primary_muscle); setSecondary(existing.secondary_muscles);
    setTracking(existing.tracking_type); setStep(existing.weight_step); setBar(existing.bar_weight); setUsesBar(existing.bar_weight !== null);
    setRest(existing.default_rest_sec); setBwPct(existing.bodyweight_pct || 1); setNotes(existing.notes ?? ''); setReady(true);
  }, [existing, ready]);

  if (!ready) return <Page title="Ejercicio" onBack={closeOverlay}><div /></Page>;

  const toggleSecondary = (muscle_id: string) =>
    setSecondary((s) => (s.some((x) => x.muscle_id === muscle_id) ? s.filter((x) => x.muscle_id !== muscle_id) : [...s, { muscle_id, factor: 0.5 }]));
  const setFactor = (muscle_id: string, factor: number) => setSecondary((s) => s.map((x) => (x.muscle_id === muscle_id ? { ...x, factor } : x)));

  const save = async () => {
    if (!name.trim()) { toast('Ponle un nombre al ejercicio', { tone: 'error' }); return; }
    await saveExercise({
      id, name: name.trim(), primary_muscle: primary, secondary_muscles: secondary.filter((s) => s.muscle_id !== primary), tracking_type: tracking,
      weight_step: step && step > 0 ? step : 2.5, bar_weight: tracking === 'weight_reps' && usesBar ? bar ?? 20 : null,
      default_rest_sec: rest && rest > 0 ? Math.round(rest) : defaultRest, bodyweight_pct: tracking === 'bodyweight_reps' ? bwPct ?? 1 : 0, notes: notes.trim() || null,
    });
    toast('Ejercicio guardado');
    closeOverlay();
  };

  return (
    <Page title={id ? 'Editar ejercicio' : 'Nuevo ejercicio'} onBack={closeOverlay}>
      <div className="space-y-6 px-4 pb-12 pt-5">
        <Field label="Nombre">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Press banca" autoCapitalize="sentences" />
        </Field>

        <div>
          <p className="mb-1.5 text-sm font-semibold text-dim">Músculo principal</p>
          <div role="radiogroup" aria-label="Músculo principal" className="grid grid-cols-3 gap-2">
            {muscles.map((m) => (
              <button key={m.id} role="radio" aria-checked={primary === m.id} onClick={() => setPrimary(m.id)}
                className={cx('min-h-12 rounded-xl px-2 font-bold', primary === m.id ? 'bg-plate-yellow text-black' : 'bg-surface text-dim')}>{m.name}</button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1 text-sm font-semibold text-dim">Músculos secundarios (opcional)</p>
          <p className="mb-2 text-xs text-faint">Cuentan como una fracción de serie. Un press de banca trabaja tríceps y hombro, por ejemplo.</p>
          <div className="grid grid-cols-3 gap-2">
            {muscles.filter((m) => m.id !== primary).map((m) => {
              const on = secondary.some((s) => s.muscle_id === m.id);
              return (
                <button key={m.id} role="checkbox" aria-checked={on} onClick={() => toggleSecondary(m.id)}
                  className={cx('min-h-12 rounded-xl px-2 font-bold', on ? 'bg-plate-blue text-black' : 'bg-surface text-dim')}>{m.name}</button>
              );
            })}
          </div>
          {secondary.length > 0 && (
            <div className="mt-3 space-y-2">
              {secondary.filter((s) => s.muscle_id !== primary).map((s) => (
                <div key={s.muscle_id} className="flex items-center gap-3">
                  <span className="w-24 shrink-0 font-semibold">{muscles.find((m) => m.id === s.muscle_id)?.name}</span>
                  <div className="flex-1">
                    <Segmented label={`Peso de ${s.muscle_id}`} value={String(s.factor)} onChange={(v) => setFactor(s.muscle_id, Number(v))}
                      options={[{ value: '0.25', label: '¼ serie' }, { value: '0.5', label: '½ serie' }, { value: '0.75', label: '¾ serie' }]} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-sm font-semibold text-dim">Qué anotas en cada serie</p>
          <Segmented label="Tipo de seguimiento" value={tracking} options={TRACKING} onChange={setTracking} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          {tracking !== 'time' && <Field label="Salto de peso"><NumberInput label="Salto de peso" unit="kg" value={step} onChange={setStep} /></Field>}
          <Field label="Descanso"><NumberInput label="Descanso" unit="s" value={rest} onChange={setRest} /></Field>
        </div>

        {tracking === 'bodyweight_reps' && (
          <Field label="Parte de tu peso que mueves" hint="1 = todo tu peso (dominadas, fondos). Unas flexiones mueven alrededor de 0,65.">
            <NumberInput label="Parte del peso corporal" value={bwPct} onChange={setBwPct} />
          </Field>
        )}

        {tracking === 'weight_reps' && (
          <div className="space-y-3">
            <Check_ label="Se hace con barra (calcula los discos)" checked={usesBar} onChange={(v) => { setUsesBar(v); if (v && bar === null) setBar(20); }} />
            {usesBar && <Field label="Peso de la barra"><NumberInput label="Peso de la barra" unit="kg" value={bar} onChange={setBar} /></Field>}
          </div>
        )}

        <Field label="Notas (opcional)">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={cx(inputClass, 'py-3')} placeholder="Ajuste del banco, agarre…" />
        </Field>

        <div className="space-y-3">
          <Button tone="primary" block className="min-h-14 text-lg" onClick={() => void save()}>Guardar ejercicio</Button>
          {existing && (
            <Button block tone="ghost" onClick={async () => {
              const archive = !existing.archived_at;
              await setExerciseArchived(existing.id, archive);
              toast(archive ? 'Ejercicio archivado: sigue en tu historial' : 'Ejercicio recuperado');
              closeOverlay();
            }}>{existing.archived_at ? 'Recuperar ejercicio' : 'Archivar ejercicio'}</Button>
          )}
        </div>
      </div>
    </Page>
  );
}
