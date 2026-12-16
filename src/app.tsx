import { BarChart3, Dumbbell, History, ListChecks, Users, X } from 'lucide-react';
import { useEffect } from 'react';
import { accessStore } from './data/access';
import { openSavedAccess } from './data/account';
import { ensureDefaults } from './data/actions';
import { startSyncLoop, syncStatus } from './data/sync-runner';
import { ConfirmHost, cx } from './components/ui';
import { restStore } from './lib/rest-timer';
import { closeOverlay, goTab, overlayStore, tabStore, type Tab } from './lib/nav';
import { ACCOUNT } from './lib/prefs';
import { dismissToast, toastStore } from './lib/toast';
import { AccountScreen } from './features/account/AccountScreen';
import { AuthScreen } from './features/account/AuthScreen';
import { AnalyticsScreen } from './features/analytics/AnalyticsScreen';
import { FriendScreen } from './features/group/FriendScreen';
import { GroupScreen } from './features/group/GroupScreen';
import { ProfileScreen } from './features/group/ProfileScreen';
import { HistoryScreen } from './features/history/HistoryScreen';
import { WorkoutDetail } from './features/history/WorkoutDetail';
import { ExerciseEditor } from './features/routines/ExerciseEditor';
import { RoutineEditor } from './features/routines/RoutineEditor';
import { RoutinesScreen } from './features/routines/RoutinesScreen';
import { SettingsScreen } from './features/settings/SettingsScreen';
import { RestBar, RestFlash } from './features/train/RestBar';
import { TrainScreen } from './features/train/TrainScreen';

const TABS: { id: Tab; label: string; icon: typeof Dumbbell }[] = [
  { id: 'train', label: 'Entrenar', icon: Dumbbell },
  { id: 'routines', label: 'Rutinas', icon: ListChecks },
  { id: 'history', label: 'Historial', icon: History },
  { id: 'analytics', label: 'Análisis', icon: BarChart3 },
  { id: 'group', label: 'Grupo', icon: Users },
];

function SyncDot() {
  const { state, pending } = syncStatus.use();
  if (state === 'idle' && !pending) return null;
  const bad = state === 'auth' || state === 'error';
  return (
    <span role="status" aria-label={bad ? 'Error de sincronización' : 'Cambios pendientes de sincronizar'} className={cx('pointer-events-none fixed right-2 top-[calc(env(safe-area-inset-top)+0.25rem)] z-30 size-2.5 rounded-full', bad ? 'bg-plate-red' : 'bg-plate-yellow')} />
  );
}

function Toasts() {
  const toasts = toastStore.use();
  const resting = restStore.use() !== null;
  return (
    <div className={cx('pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4', resting ? 'bottom-[calc(env(safe-area-inset-bottom)+9.5rem)]' : 'bottom-[calc(env(safe-area-inset-bottom)+5.5rem)]')} aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('sheet-in pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl py-2 pl-4 pr-2 font-semibold shadow-lg', t.tone === 'error' ? 'bg-plate-red text-black' : 'bg-ink text-black')}>
          <span className="py-1">{t.text}</span>
          {t.action && <button onClick={() => { t.action!.run(); dismissToast(t.id); }} className="min-h-10 rounded-xl px-3 font-extrabold text-[#1d4fb8] active:bg-black/10">{t.action.label}</button>}
          <button aria-label="Cerrar aviso" onClick={() => dismissToast(t.id)} className="grid size-10 place-items-center rounded-xl active:bg-black/10"><X size={18} /></button>
        </div>
      ))}
    </div>
  );
}

/** Decide qué se ve según quién haya entrado. Al cambiar de cuenta se monta todo de nuevo, con su propia base. */
export function Root() {
  const access = accessStore.use();
  useEffect(() => {
    void openSavedAccess();
    // Otra pestaña ha entrado o salido: se recarga para no seguir con los datos de otra persona
    const onStorage = (e: StorageEvent) => {
      const id = (json: string | null) => (json ? (JSON.parse(json) as { id: string }).id : null);
      if (e.key === ACCOUNT && id(e.oldValue) !== id(e.newValue)) location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  if (access.kind === 'loading') return null;
  if (access.kind === 'none') return <><AuthScreen /><Toasts /><ConfirmHost /></>;
  return <App key={access.kind === 'account' ? access.account.id : 'legacy'} />;
}

function App() {
  const tab = tabStore.use();
  const overlays = overlayStore.use();
  const top = overlays.at(-1);

  useEffect(() => {
    void ensureDefaults();
    return startSyncLoop();
  }, []);

  return (
    <div className="mx-auto flex h-full max-w-xl flex-col bg-bg">
      <SyncDot />
      <main className="relative min-h-0 flex-1">
        {tab === 'train' && <TrainScreen />}
        {tab === 'routines' && <RoutinesScreen />}
        {tab === 'history' && <HistoryScreen />}
        {tab === 'analytics' && <AnalyticsScreen />}
        {tab === 'group' && <GroupScreen />}
        {top && (
          <div className="absolute inset-0 z-20 bg-bg">
            {top.kind === 'settings' && <SettingsScreen />}
            {top.kind === 'account' && <AccountScreen />}
            {top.kind === 'profile' && <ProfileScreen />}
            {top.kind === 'friend' && <FriendScreen key={top.username} username={top.username} />}
            {top.kind === 'auth' && <AuthScreen start={top.view} onBack={closeOverlay} />}
            {top.kind === 'routine' && <RoutineEditor key={top.id ?? 'new'} id={top.id} />}
            {top.kind === 'exercise' && <ExerciseEditor key={top.id ?? 'new'} id={top.id} />}
            {top.kind === 'workout' && <WorkoutDetail key={top.id} id={top.id} />}
          </div>
        )}
      </main>
      <RestBar />
      <nav aria-label="Secciones" className="pb-safe grid grid-cols-5 border-t border-line bg-bg">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} aria-current={tab === id && !top ? 'page' : undefined} onClick={() => goTab(id)}
            className={cx('flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-bold', tab === id ? 'text-plate-yellow' : 'text-faint')}>
            <Icon size={24} strokeWidth={tab === id ? 2.6 : 2} />
            {label}
          </button>
        ))}
      </nav>
      <Toasts />
      <ConfirmHost />
      <RestFlash />
    </div>
  );
}
