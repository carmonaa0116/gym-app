import type { ReactNode } from 'react';
import type { AvatarColor } from '../../../shared/account';
import { isOffline } from '../../data/api';
import { Button, Empty } from '../../components/ui';
import { fmtKg, fmtMonth, localDay } from '../../lib/format';
import { Avatar } from '../account/parts';

export function Identity({ name, username, color, since, children }: { name: string; username: string; color: AvatarColor; since?: number; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <Avatar name={name} color={color} big />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-2xl font-extrabold">{name}</h2>
        <p className="truncate text-dim">@{username}</p>
        {!!since && <p className="text-sm text-faint">Desde {fmtMonth(localDay(since)).toLowerCase()}</p>}
      </div>
      {children}
    </div>
  );
}

export function StatTiles({ workouts, streak, tonnage_kg, hint }: { workouts: number; streak: number; tonnage_kg: number; hint?: string }) {
  const tiles = [
    { label: workouts === 1 ? 'Entreno' : 'Entrenos', value: String(workouts) },
    { label: streak === 1 ? 'Semana de racha' : 'Semanas de racha', value: String(streak) },
    { label: 'Tonelaje 30 días', value: fmtKg(tonnage_kg) },
  ];
  return (
    <div>
      <div className="grid grid-cols-3 gap-2" role="list" aria-label="Resumen">
        {tiles.map((t) => (
          <div key={t.label} role="listitem" className="rounded-2xl bg-surface p-3">
            <p className="num text-3xl">{t.value}</p>
            <p className="text-xs font-semibold text-dim">{t.label}</p>
          </div>
        ))}
      </div>
      {hint && <p className="mt-2 text-xs text-faint">{hint}</p>}
    </div>
  );
}

export function RecordRow({ exercise, value, e1rm }: { exercise: string; value: string; e1rm: string | null }) {
  return (
    <li className="flex min-h-14 items-center gap-3 rounded-2xl bg-surface px-4 py-2">
      <span className="min-w-0 flex-1 font-bold">{exercise}</span>
      <span className="shrink-0 text-right">
        <span className="num block text-2xl">{value}</span>
        {e1rm && <span className="block text-sm text-dim">1RM {e1rm}</span>}
      </span>
    </li>
  );
}

/** Lo de los amigos no se guarda en el móvil: sin red, se dice claro y se puede reintentar. */
export function RemoteProblem({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <Empty title={isOffline(error) ? 'Sin conexión' : 'No se puede mostrar'}>
      <p>{isOffline(error) ? 'Para ver a tus amigos hace falta internet. Lo tuyo sigue funcionando.' : error.message}</p>
      <Button className="mt-4" onClick={onRetry}>Reintentar</Button>
    </Empty>
  );
}
