import { useState, type FormEvent, type ReactNode } from 'react';
import { accountProblem, AVATAR_COLORS, findCode, normalizeUsername } from '../../../shared/account';
import { claim, login, register, resetPassword, type Welcome } from '../../data/account';
import { ApiError } from '../../data/api';
import { Button, Field, inputClass, Page } from '../../components/ui';
import { canInstall, currentPlace, install, type Place } from '../../lib/platform';
import { getApiKey, loadAccount, setSkipsInstall, skipsInstall } from '../../lib/prefs';
import { toast } from '../../lib/toast';
import { CodeBox, FormError, PasswordField, useAction, usernameInput } from './parts';

export type AuthView = 'login' | 'register' | 'claim' | 'forgot';

/** Entrar, crear la cuenta y recuperar la contraseña. `onBack`: abierta encima de la app, sin dejar de poder entrenar. */
export function AuthScreen({ start = 'login', onBack }: { start?: AuthView; onBack?: () => void }) {
  const [view, setView] = useState<AuthView>(start);
  const [username, setUsername] = useState(() => loadAccount()?.username ?? '');
  const [welcome, setWelcome] = useState<Welcome | null>(null);
  const [place, setPlace] = useState<Place>(() => (skipsInstall() ? 'app' : currentPlace()));

  if (welcome) return <RecoveryStep code={welcome.recovery_code} username={normalizeUsername(username)} onDone={welcome.enter} />;
  if (place !== 'app' && !onBack) return <InstallStep place={place} onSkip={() => { setSkipsInstall(); setPlace('app'); }} />;

  const shared = { username, setUsername, onWelcome: setWelcome, go: setView };
  if (view === 'login') return <LoginStep {...shared} onBack={onBack} />;
  const back = view === start && onBack ? onBack : () => setView('login');
  if (view === 'forgot') return <ForgotStep {...shared} onBack={back} />;
  return <SignUpStep {...shared} claiming={view === 'claim'} onBack={back} />;
}

interface StepProps { username: string; setUsername: (v: string) => void; onWelcome: (w: Welcome) => void; go: (view: AuthView) => void }

/** Una barra cargada: la misma imagen que la calculadora de discos */
function Barbell() {
  const plates = [['bg-plate-red', 'h-20'], ['bg-plate-blue', 'h-18'], ['bg-plate-yellow', 'h-14'], ['bg-plate-green', 'h-10']] as const;
  return (
    <div aria-hidden className="flex items-center gap-1.5">
      <span className="h-2.5 w-6 rounded-l-full bg-faint" />
      {plates.map(([color, height]) => <span key={color} className={`w-5 rounded-md ${color} ${height}`} />)}
      <span className="h-2.5 flex-1 rounded-r-full bg-faint" />
    </div>
  );
}

function Form({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return <form noValidate className="space-y-5" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>{children}</form>;
}

// ---------- Entrar ----------

function LoginStep({ username, setUsername, go, onBack }: StepProps & { onBack?: () => void }) {
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();
  const submit = () => {
    if (!username.trim() || !password) return setError('Escribe tu usuario y tu contraseña');
    void run(() => login(username, password));
  };

  const form = (
    <>
      <Form onSubmit={submit}>
        <Field label="Usuario"><input {...usernameInput} value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <PasswordField label="Contraseña" value={password} onChange={setPassword} autoComplete="current-password" />
        <FormError>{error}</FormError>
        <Button tone="primary" block type="submit" disabled={busy} className="min-h-14 text-lg">{busy ? 'Entrando…' : 'Entrar'}</Button>
      </Form>
      <Button tone="ghost" block className="mt-2" onClick={() => go('forgot')}>¿Has olvidado la contraseña?</Button>
    </>
  );
  if (onBack) return <Page title="Entrar" onBack={onBack}><div className="px-4 pb-12 pt-5">{form}</div></Page>;

  return (
    <div className="pt-safe pb-safe mx-auto flex h-full max-w-xl flex-col overflow-y-auto bg-bg">
      <div className="m-auto w-full px-6 py-8">
        <Barbell />
        <h1 className="mb-8 mt-6 text-3xl font-extrabold">Entra en tu cuenta</h1>
        {form}
        <div className="mt-8 border-t border-line pt-6">
          <p className="mb-3 text-center text-dim">¿Aún no tienes cuenta? Necesitas una invitación.</p>
          <Button block onClick={() => go('register')}>Crear cuenta</Button>
        </div>
      </div>
    </div>
  );
}

// ---------- Crear la cuenta ----------

function SignUpStep({ username, setUsername, onWelcome, go, claiming, onBack }: StepProps & { claiming: boolean; onBack: () => void }) {
  const savedKey = claiming ? getApiKey() : null;
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();

  const submit = () => {
    const data = { name, username, password };
    const given = savedKey ?? code.trim();
    if (!given) return setError('Pega el código de tu invitación');
    const problem = accountProblem(data);
    if (problem) return setError(problem);
    void run(async () => {
      try {
        const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]!;
        const invitation = savedKey ? null : findCode(given);
        if (invitation) return onWelcome(await register({ ...data, color, code: invitation }));
        // El administrador no tiene quien le invite: en ese campo pega la API_KEY del servidor
        if (!savedKey && given.length <= 20) throw new Error('Ese código no parece una invitación. Son 16 letras y números');
        onWelcome(await claim({ ...data, color, key: given }));
      } catch (e) {
        if (e instanceof ApiError && e.code === 'already_claimed') { toast(e.message, { ms: 6000 }); go('login'); return; }
        throw e;
      }
    });
  };

  return (
    <Page title={claiming ? 'Crea tu cuenta' : 'Crear cuenta'} onBack={onBack}>
      <div className="space-y-5 px-4 pb-12 pt-5">
        {claiming && <p className="text-dim">Tus entrenos, rutinas y ajustes pasan a tu cuenta. No se pierde nada.</p>}
        <Form onSubmit={submit}>
          {!savedKey && (
            <Field label="Código de invitación" hint="Puedes pegar el mensaje entero: se queda solo con el código.">
              <input value={code} onChange={(e) => setCode(findCode(e.target.value) ?? e.target.value)} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                placeholder="XXXX-XXXX-XXXX-XXXX" className={inputClass} />
            </Field>
          )}
          <Field label="Tu nombre" hint="Como te verán tus amigos.">
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" maxLength={40} className={inputClass} />
          </Field>
          <Field label="Usuario" hint="Para entrar. No se puede cambiar después.">
            <input {...usernameInput} value={username} onChange={(e) => setUsername(e.target.value)} maxLength={20} />
          </Field>
          <PasswordField label="Contraseña" hint="Al menos 10 caracteres. Deja que tu móvil la guarde." value={password} onChange={setPassword} autoComplete="new-password" />
          <FormError>{error}</FormError>
          <Button tone="primary" block type="submit" disabled={busy} className="min-h-14 text-lg">{busy ? 'Creando cuenta…' : 'Crear cuenta'}</Button>
        </Form>
        {claiming && <Button tone="ghost" block onClick={() => go('login')}>Ya la creé en otro dispositivo</Button>}
      </div>
    </Page>
  );
}

// ---------- Contraseña olvidada ----------

function ForgotStep({ username, setUsername, onWelcome, onBack }: StepProps & { onBack: () => void }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();
  const submit = () => {
    const found = findCode(code);
    if (!found) return setError('Escribe el código de recuperación. Son 16 letras y números');
    const problem = accountProblem({ username, password });
    if (problem) return setError(problem);
    void run(async () => onWelcome(await resetPassword({ username, code: found, password })));
  };
  return (
    <Page title="Contraseña olvidada" onBack={onBack}>
      <div className="space-y-5 px-4 pb-12 pt-5">
        <p className="text-dim">Usa el código de recuperación que guardaste al crear la cuenta. Si no lo tienes, pídele uno al administrador del grupo.</p>
        <Form onSubmit={submit}>
          <Field label="Usuario"><input {...usernameInput} value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label="Código de recuperación">
            <input value={code} onChange={(e) => setCode(findCode(e.target.value) ?? e.target.value)} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              placeholder="XXXX-XXXX-XXXX-XXXX" className={inputClass} />
          </Field>
          <PasswordField label="Contraseña nueva" hint="Al menos 10 caracteres. Se cerrará la sesión en tus otros dispositivos." value={password} onChange={setPassword} autoComplete="new-password" />
          <FormError>{error}</FormError>
          <Button tone="primary" block type="submit" disabled={busy} className="min-h-14 text-lg">{busy ? 'Guardando…' : 'Cambiar contraseña'}</Button>
        </Form>
      </div>
    </Page>
  );
}

// ---------- Código de recuperación ----------

export const recoveryMessage = (username: string, code: string) => `Gym · usuario ${username} · código de recuperación ${code}`;

function RecoveryStep({ code, username, onDone }: { code: string; username: string; onDone: () => void }) {
  return (
    // Por encima de todo, también de la barra de pestañas: hay que terminar aquí antes de seguir
    <div className="pt-safe pb-safe fixed inset-0 z-40 flex flex-col overflow-y-auto bg-bg">
      <div className="m-auto w-full max-w-xl space-y-5 px-6 py-8">
        <h1 className="text-3xl font-extrabold">Guarda este código</h1>
        <p className="text-dim">Si un día olvidas la contraseña, con él pondrás otra tú mismo. No se volverá a mostrar: guárdalo en Notas o donde guardes tus contraseñas.</p>
        <CodeBox code={code} message={recoveryMessage(username, code)} />
        <Button tone="primary" block className="min-h-14 text-lg" onClick={onDone}>Ya lo he guardado</Button>
      </div>
    </div>
  );
}

// ---------- Instalar ----------

function InstallStep({ place, onSkip }: { place: Exclude<Place, 'app'>; onSkip: () => void }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.origin); toast('Enlace copiado'); } catch { toast(location.origin, { ms: 8000 }); }
  };
  const steps = place === 'ios'
    ? ['Pulsa el botón Compartir de Safari.', 'Elige «Añadir a pantalla de inicio».', 'Abre Gym desde el icono nuevo y entra allí.']
    : ['Abre el menú de Chrome (⋮).', 'Elige «Instalar aplicación» o «Añadir a pantalla de inicio».', 'Abre Gym desde el icono nuevo y entra allí.'];
  return (
    <div className="pt-safe pb-safe mx-auto flex h-full max-w-xl flex-col overflow-y-auto bg-bg">
      <div className="m-auto w-full space-y-6 px-6 py-8">
        <Barbell />
        {place === 'embedded' ? (
          <>
            <h1 className="text-3xl font-extrabold">Ábrela en tu navegador</h1>
            <p className="text-dim">Estás dentro de otra app y aquí no se puede instalar. Copia el enlace y pégalo en Safari si tienes iPhone, o en Chrome si tienes Android.</p>
            <Button tone="primary" block className="min-h-14 text-lg" onClick={() => void copy()}>Copiar enlace</Button>
          </>
        ) : (
          <>
            <h1 className="text-3xl font-extrabold">Instala Gym en tu móvil</h1>
            <ol className="space-y-3">
              {steps.map((text, i) => (
                <li key={text} className="flex items-center gap-3 rounded-2xl bg-surface p-4">
                  <span className="num grid size-9 shrink-0 place-items-center rounded-lg bg-raised text-xl">{i + 1}</span>
                  <span className="font-semibold">{text}</span>
                </li>
              ))}
            </ol>
            {canInstall() && <Button tone="primary" block className="min-h-14 text-lg" onClick={() => void install()}>Instalar</Button>}
          </>
        )}
        <Button tone="ghost" block onClick={onSkip}>Seguir sin instalar</Button>
      </div>
    </div>
  );
}
