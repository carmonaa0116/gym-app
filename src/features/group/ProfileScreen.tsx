import { Settings } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { computeStats, parseWeekStart } from '../../../shared/metrics';
import { accessStore } from '../../data/access';
import { refreshAccount } from '../../data/account';
import { useMetricsData, useSetting } from '../../data/queries';
import { Empty, IconButton, Page } from '../../components/ui';
import { fmtNum, localDay } from '../../lib/format';
import { closeOverlay, openOverlay } from '../../lib/nav';
import { Identity, RecordRow, StatTiles } from './parts';

/** Mi perfil. Se calcula en el móvil: funciona sin red e incluye lo que aún no se ha subido. */
export function ProfileScreen() {
  const access = accessStore.use();
  const data = useMetricsData();
  const today = localDay();
  const weekStart = parseWeekStart(useSetting('week_start', 'monday'));
  const stats = useMemo(() => (data ? computeStats(data, today, weekStart) : null), [data, today, weekStart]);
  useEffect(() => { void refreshAccount().catch(() => undefined); }, []);
  if (access.kind !== 'account') return null;
  const { account } = access;

  return (
    <Page title="Tu perfil" onBack={closeOverlay} right={<IconButton label="Tu cuenta" onClick={() => openOverlay({ kind: 'account' })}><Settings size={22} /></IconButton>}>
      <div className="space-y-6 px-4 pb-12 pt-5">
        <Identity name={account.name} username={account.username} color={account.color} since={account.created_at} />
        {stats && (
          <>
            <StatTiles {...stats} />
            <section aria-label="Récords" className="space-y-3">
              <h2 className="text-lg font-extrabold">Récords</h2>
              {stats.records.length ? (
                <ul className="space-y-2">
                  {stats.records.map((r) => <RecordRow key={r.exercise_id} exercise={r.exercise} value={`${fmtNum(r.top_weight_kg)} kg`} e1rm={r.e1rm_kg === null ? null : `${fmtNum(r.e1rm_kg, 1)} kg`} />)}
                </ul>
              ) : <Empty title="Todavía sin récords">Termina un entreno y aquí verás tu mejor marca en cada ejercicio.</Empty>}
            </section>
            <p className="text-sm text-dim">
              {account.is_private ? 'Tu perfil es privado: los demás solo ven tu nombre y tu avatar.' : 'En los ejercicios con tu propio peso, los demás solo ven el lastre. Tu peso corporal no se comparte.'}
            </p>
          </>
        )}
      </div>
    </Page>
  );
}
