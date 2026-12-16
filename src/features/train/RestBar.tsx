import { Minus, Plus, SkipForward } from 'lucide-react';
import { fmtClock } from '../../lib/format';
import { adjustRest, flashStore, stopRest, useRest } from '../../lib/rest-timer';
import { cx, IconButton } from '../../components/ui';

/** Descanso en curso: barra fija sobre la barra de pestañas, con el tiempo grande. */
export function RestBar() {
  const rest = useRest();
  if (!rest) return null;
  const progress = rest.done ? 1 : 1 - rest.remaining / Math.max(1, rest.total);

  return (
    <div role="timer" aria-label="Descanso" className={cx('relative overflow-hidden border-t border-line', rest.done ? 'bg-plate-green text-black' : 'bg-surface')}>
      {!rest.done && <div className="absolute inset-y-0 left-0 bg-plate-blue/25" style={{ width: `${progress * 100}%`, transition: 'width 0.3s linear' }} />}
      <div className="relative flex items-center gap-1 px-2 py-2">
        <IconButton label="15 segundos menos" onClick={() => adjustRest(-15)} className={rest.done ? 'text-black' : ''}><Minus size={22} /></IconButton>
        <div className="min-w-0 flex-1 text-center">
          <div className="num text-5xl leading-none">{rest.done ? '¡Ya!' : fmtClock(rest.remaining)}</div>
          <div className={cx('truncate text-xs font-semibold', rest.done ? 'text-black/70' : 'text-dim')}>{rest.done ? 'Siguiente serie' : `Descanso · ${rest.label}`}</div>
        </div>
        <IconButton label="15 segundos más" onClick={() => adjustRest(15)} className={rest.done ? 'text-black' : ''}><Plus size={22} /></IconButton>
        <IconButton label={rest.done ? 'Cerrar descanso' : 'Saltar descanso'} onClick={stopRest} className={rest.done ? 'text-black' : ''}><SkipForward size={22} /></IconButton>
      </div>
    </div>
  );
}

/** Destello de pantalla completa al terminar el descanso (el iPhone no vibra desde la web). */
export function RestFlash() {
  const n = flashStore.use();
  if (!n) return null;
  return <div key={n} aria-hidden className="flash pointer-events-none fixed inset-0 z-50 bg-plate-green/60" />;
}
