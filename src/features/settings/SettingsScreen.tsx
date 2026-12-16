import { Check, ChevronRight, Download, RefreshCw } from 'lucide-react';
import { accessStore } from '../../data/access';
import { loadStarterExercises } from '../../data/actions';
import { buildCsv, buildJson, loadTables, saveFile } from '../../data/export';
import { useExercises, useMuscles, useSetting } from '../../data/queries';
import { saveSetting, updateRows } from '../../data/repo';
import { syncNow, syncStatus } from '../../data/sync-runner';
import { Button, cx, Field, NumberInput, Page, Segmented } from '../../components/ui';
import { fmtDuration } from '../../lib/format';
import { closeOverlay, openOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';
import { DEFAULT_REST } from '../../lib/training';
import { parseWeekStart } from '../../../shared/metrics';
import { Avatar } from '../account/parts';

const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25, 0.5];

const STATE_TEXT = {
  idle: 'Todo guardado en tu cuenta',
  syncing: 'Sincronizando…',
  offline: 'Sin conexión: se enviará al volver',
  noaccount: 'Crea tu cuenta para guardar en la nube',
  auth: 'Vuelve a entrar para sincronizar',
  error: 'No se pudo sincronizar',
} as const;

function AccountCard() {
  const access = accessStore.use();
  const account = access.kind === 'account' ? access.account : null;
  return (
    <button onClick={() => openOverlay(account ? { kind: 'account' } : { kind: 'auth', view: 'claim' })} className="flex min-h-20 w-full items-center gap-4 rounded-2xl bg-surface p-4 text-left active:bg-raised">
      {account && <Avatar name={account.name} color={account.color} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-lg font-extrabold">{account?.name ?? 'Crea tu cuenta'}</span>
        <span className="block truncate text-sm text-dim">{account ? `@${account.username} · contraseña, dispositivos y salir` : 'Tus entrenos pasan a ella y no se pierde nada'}</span>
      </span>
      <ChevronRight size={20} className="text-faint" />
    </button>
  );
}

export function SettingsScreen() {
  const status = syncStatus.use();
  const saved = status.state === 'idle' && !status.pending;
  const bodyweight = useSetting<number | null>('bodyweight_kg', null);
  const plates = useSetting<number[]>('plates', [25, 20, 15, 10, 5, 2.5, 1.25]);
  const weekStart = parseWeekStart(useSetting('week_start', 'monday'));
  const rest = useSetting('default_rest_sec', DEFAULT_REST);
  const muscles = useMuscles();
  const exercises = useExercises();

  const exportAs = async (format: 'json' | 'csv') => {
    const content = format === 'json' ? await buildJson() : buildCsv(await loadTables());
    const how = await saveFile(content, format);
    if (how === 'downloaded') toast('Archivo descargado');
  };

  const togglePlate = (p: number) => {
    const next = plates.includes(p) ? plates.filter((x) => x !== p) : [...plates, p].sort((a, b) => b - a);
    void saveSetting('plates', next);
  };

  return (
    <Page title="Ajustes" onBack={closeOverlay}>
      <div className="space-y-8 px-4 pb-12 pt-5">
        <AccountCard />

        <section aria-label="Sincronización" className="space-y-3">
          <h2 className="text-lg font-extrabold">Sincronización</h2>
          <div className="rounded-2xl bg-surface p-4">
            <p className={cx('flex items-center gap-2 font-bold', saved ? 'text-plate-green' : status.state === 'syncing' || status.state === 'idle' ? 'text-plate-blue' : status.state === 'offline' ? 'text-dim' : 'text-plate-red')}>
              {saved && <Check size={18} strokeWidth={3} />}
              {status.state === 'idle' && !saved ? 'Cambios por enviar' : STATE_TEXT[status.state]}
            </p>
            <p className="mt-1 text-sm text-dim">
              {status.pending ? `${status.pending} cambios pendientes de enviar` : 'Nada pendiente'}
              {status.lastAt ? ` · última vez hace ${fmtDuration((Date.now() - status.lastAt) / 1000)}` : ''}
            </p>
            {status.message && status.state !== 'idle' && <p className="mt-1 text-sm text-faint">{status.message}</p>}
            <Button className="mt-3" onClick={() => void syncNow()} disabled={status.state === 'syncing'}><RefreshCw size={18} />Sincronizar ahora</Button>
          </div>
        </section>

        <section aria-label="Peso corporal" className="space-y-3">
          <h2 className="text-lg font-extrabold">Peso corporal</h2>
          <Field label="Tu peso actual" hint="Cuenta en dominadas, fondos y otros ejercicios con tu propio peso. Cada entreno guarda el peso del día.">
            <NumberInput label="Peso corporal" unit="kg" value={bodyweight} onChange={(v) => void saveSetting('bodyweight_kg', v)} />
          </Field>
        </section>

        <section aria-label="Entrenamiento" className="space-y-4">
          <h2 className="text-lg font-extrabold">Entrenamiento</h2>
          <div>
            <span className="mb-1.5 block text-sm font-semibold text-dim">La semana empieza en</span>
            <Segmented label="Inicio de semana" value={weekStart} onChange={(v) => void saveSetting('week_start', v)} options={[{ value: 'monday', label: 'Lunes' }, { value: 'sunday', label: 'Domingo' }]} />
            <p className="mt-1 text-xs text-faint">Cambia las series por semana y tu racha.</p>
          </div>
          <Field label="Descanso por defecto" hint="Para los ejercicios que crees a partir de ahora. Los que ya tienes no cambian.">
            <NumberInput label="Descanso por defecto" unit="s" value={rest} onChange={(v) => v !== null && v >= 5 && v <= 1800 && void saveSetting('default_rest_sec', Math.round(v))} />
          </Field>
        </section>

        <section aria-label="Discos" className="space-y-3">
          <h2 className="text-lg font-extrabold">Discos que tienes</h2>
          <p className="text-sm text-dim">Se usan para calcular qué poner a cada lado de la barra.</p>
          <div className="flex flex-wrap gap-2">
            {PLATES.map((p) => (
              <button key={p} role="checkbox" aria-checked={plates.includes(p)} onClick={() => togglePlate(p)}
                className={cx('num min-h-12 min-w-16 rounded-xl px-3 text-xl', plates.includes(p) ? 'bg-plate-yellow text-black' : 'bg-surface text-dim')}>{p} kg</button>
            ))}
          </div>
        </section>

        <section aria-label="Volumen semanal" className="space-y-3">
          <h2 className="text-lg font-extrabold">Series semanales por músculo</h2>
          <p className="text-sm text-dim">Por debajo del primer número no mantienes; entre el segundo y el tercero progresas; por encima del tercero te pasas.</p>
          <div className="space-y-2">
            {muscles.map((m) => (
              <div key={m.id} className="rounded-2xl bg-surface p-3">
                <p className="mb-2 font-bold">{m.name}</p>
                <div className="grid grid-cols-3 gap-2">
                  {([['sets_maintenance', 'Mantener'], ['sets_optimal_min', 'Óptimo desde'], ['sets_optimal_max', 'Óptimo hasta']] as const).map(([field, label]) => (
                    <div key={field}>
                      <span className="mb-1 block text-xs text-dim">{label}</span>
                      <NumberInput label={`${m.name}: ${label}`} value={m[field]} onChange={(v) => v !== null && v >= 0 && void updateRows('muscle_groups', [m.id], { [field]: v })} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Datos" className="space-y-3">
          <h2 className="text-lg font-extrabold">Tus datos</h2>
          <div className="grid grid-cols-2 gap-3">
            <Button onClick={() => void exportAs('csv')}><Download size={18} />Excel (CSV)</Button>
            <Button onClick={() => void exportAs('json')}><Download size={18} />Copia (JSON)</Button>
          </div>
          <p className="text-sm text-dim">Se genera desde este móvil, así que incluye todo lo que has anotado aunque aún no se haya sincronizado.</p>
          {!exercises.length && (
            <Button onClick={async () => toast(`${await loadStarterExercises()} ejercicios añadidos`)}>Cargar ejercicios básicos</Button>
          )}
        </section>
      </div>
    </Page>
  );
}
