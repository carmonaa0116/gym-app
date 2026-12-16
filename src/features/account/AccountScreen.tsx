import { LogOut, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { AVATAR_COLORS, accountProblem, normalizeUsername, type Account, type Invite, type SessionInfo } from '../../../shared/account';
import { accessStore } from '../../data/access';
import {
  cancelInvite, changePassword, closeSession, createInvite, deleteAccount, editProfile, listInvites, listSessions, logout, newRecoveryCode, refreshAccount,
} from '../../data/account';
import { Button, Check_, confirmAction, cx, Field, inputClass, Page, Sheet } from '../../components/ui';
import { fmtShortDay, localDay } from '../../lib/format';
import { closeOverlay } from '../../lib/nav';
import { toast } from '../../lib/toast';
import { recoveryMessage } from './AuthScreen';
import { Avatar, AVATAR_BG, CodeBox, FormError, PasswordField, useAction, useRemote, usernameInput } from './parts';

const COLOR_NAMES = { yellow: 'Amarillo', blue: 'Azul', red: 'Rojo', green: 'Verde' } as const;

export function AccountScreen() {
  const access = accessStore.use();
  useEffect(() => { void refreshAccount().catch(() => undefined); }, []);
  if (access.kind !== 'account') return null;
  const { account } = access;
  return (
    <Page title="Tu cuenta" onBack={closeOverlay}>
      <div className="space-y-8 px-4 pb-12 pt-5">
        <Profile account={account} />
        <Privacy account={account} />
        <Security account={account} />
        <Sessions />
        {account.is_admin && <Invites />}
        <Leave account={account} />
      </div>
    </Page>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="space-y-3"><h2 className="text-lg font-extrabold">{title}</h2>{children}</section>;
}

// ---------- Nombre y color ----------

function Profile({ account }: { account: Account }) {
  const [name, setName] = useState(account.name);
  const { busy, error, setError, run } = useAction();
  useEffect(() => setName(account.name), [account.name]);
  const save = () => {
    const problem = accountProblem({ name });
    if (problem) return setError(problem);
    void run(async () => { await editProfile({ name }); toast('Nombre guardado'); });
  };
  return (
    <section aria-label="Perfil" className="space-y-4">
      <div className="flex items-center gap-4">
        <Avatar name={account.name} color={account.color} big />
        <div className="min-w-0">
          <p className="truncate text-2xl font-extrabold">{account.name}</p>
          <p className="truncate text-dim">@{account.username}{account.is_admin && ' · administrador'}</p>
        </div>
      </div>
      <div role="radiogroup" aria-label="Color" className="flex gap-3">
        {AVATAR_COLORS.map((color) => (
          <button key={color} role="radio" aria-checked={account.color === color} aria-label={COLOR_NAMES[color]} onClick={() => void run(() => editProfile({ color }))}
            className={cx('size-12 rounded-full', AVATAR_BG[color], account.color === color && 'ring-2 ring-ink ring-offset-4 ring-offset-bg')} />
        ))}
      </div>
      <form className="flex items-end gap-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="flex-1"><Field label="Nombre"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" className={inputClass} /></Field></div>
        <Button type="submit" disabled={busy || name.trim() === account.name}>Guardar</Button>
      </form>
      <FormError>{error}</FormError>
    </section>
  );
}

// ---------- Privacidad ----------

function Privacy({ account }: { account: Account }) {
  const { error, run } = useAction();
  return (
    <Section title="Privacidad">
      <Check_ label="Perfil privado" checked={account.is_private} onChange={(is_private) => void run(() => editProfile({ is_private }))} />
      <p className="text-sm text-dim">{account.is_private ? 'Los demás solo ven tu nombre y tu avatar.' : 'Los demás ven tus récords, tus últimos entrenos y tus rutinas.'} Tu peso corporal y tus notas no se comparten nunca.</p>
      <FormError>{error}</FormError>
    </Section>
  );
}

// ---------- Contraseña y código de recuperación ----------

function Security({ account }: { account: Account }) {
  const [open, setOpen] = useState<'password' | 'recovery' | null>(null);
  const close = () => setOpen(null);
  return (
    <Section title="Contraseña">
      <div className="grid gap-3">
        <Button block onClick={() => setOpen('password')}>Cambiar contraseña</Button>
        <Button block onClick={() => setOpen('recovery')}>Nuevo código de recuperación</Button>
      </div>
      <p className="text-sm text-dim">El código sirve para poner otra contraseña si la olvidas. Al crear uno nuevo, el anterior deja de valer.</p>
      {open === 'password' && <PasswordSheet username={account.username} onClose={close} />}
      {open === 'recovery' && <RecoverySheet username={account.username} onClose={close} />}
    </Section>
  );
}

/** Para que el móvil sepa de qué cuenta es la contraseña que guarda */
const HiddenUsername = ({ username }: { username: string }) => <input {...usernameInput} value={username} readOnly hidden />;

function PasswordSheet({ username, onClose }: { username: string; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const { busy, error, setError, run } = useAction();
  const submit = () => {
    const problem = accountProblem({ password: next });
    if (problem) return setError(problem);
    void run(async () => { await changePassword(current, next); toast('Contraseña cambiada'); onClose(); });
  };
  return (
    <Sheet title="Cambiar contraseña" onClose={onClose}>
      <form noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <HiddenUsername username={username} />
        <PasswordField label="Contraseña actual" value={current} onChange={setCurrent} autoComplete="current-password" />
        <PasswordField label="Contraseña nueva" hint="Al menos 10 caracteres. Se cerrará la sesión en tus otros dispositivos." value={next} onChange={setNext} autoComplete="new-password" />
        <FormError>{error}</FormError>
        <Button tone="primary" block type="submit" disabled={busy || !current}>{busy ? 'Guardando…' : 'Cambiar contraseña'}</Button>
      </form>
    </Sheet>
  );
}

function RecoverySheet({ username, onClose }: { username: string; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  return (
    <Sheet title="Código de recuperación" onClose={onClose}>
      {code ? (
        <div className="space-y-5">
          <p className="text-dim">Guárdalo: no se volverá a mostrar. El anterior ya no sirve.</p>
          <CodeBox code={code} message={recoveryMessage(username, code)} />
          <Button tone="primary" block onClick={onClose}>Ya lo he guardado</Button>
        </div>
      ) : (
        <form noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); void run(async () => setCode(await newRecoveryCode(current))); }}>
          <HiddenUsername username={username} />
          <PasswordField label="Contraseña actual" value={current} onChange={setCurrent} autoComplete="current-password" />
          <FormError>{error}</FormError>
          <Button tone="primary" block type="submit" disabled={busy || !current}>{busy ? 'Creando…' : 'Crear código'}</Button>
        </form>
      )}
    </Sheet>
  );
}

// ---------- Listas que viven en el servidor ----------

const day = (ms: number) => (localDay(ms) === localDay() ? 'hoy' : `el ${fmtShortDay(localDay(ms))}`);

function Row({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return (
    <li className="flex min-h-16 items-center gap-3 rounded-2xl bg-surface py-2 pl-4 pr-2">
      <span className="min-w-0 flex-1"><span className="block truncate font-bold">{title}</span><span className="block text-sm text-dim">{detail}</span></span>
      {action}
    </li>
  );
}

function Sessions() {
  const { data, error, reload } = useRemote<SessionInfo[]>(listSessions);
  const close = async (s: SessionInfo) => {
    if (!(await confirmAction({ title: `¿Cerrar la sesión en ${s.device}?`, text: 'Tendrá que volver a entrar para sincronizar.', confirm: 'Cerrar sesión', danger: true }))) return;
    try { await closeSession(s.id); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
    void reload();
  };
  return (
    <Section title="Dispositivos">
      {error && <p className="text-dim">{error.message}</p>}
      <ul className="space-y-2">
        {data?.map((s) => (
          <Row key={s.id} title={s.device} detail={s.current ? 'Este dispositivo' : `Visto ${day(s.last_seen_at)}`}
            action={!s.current && <Button tone="danger" aria-label={`Cerrar sesión en ${s.device}`} onClick={() => void close(s)}>Cerrar</Button>} />
        ))}
      </ul>
    </Section>
  );
}

// ---------- Invitaciones (administrador) ----------

const inviteMessage = (code: string) => [
  `Te invito a Gym, mi app de entrenamiento: ${location.origin}`,
  'Ábrela en Safari (iPhone) o Chrome (Android) y añádela a la pantalla de inicio.',
  `Después pulsa «Crear cuenta» y pega este código: ${code}`,
  'Sirve una vez y caduca en 7 días.',
].join('\n');
const resetMessage = (username: string, code: string) =>
  `Gym: para poner otra contraseña, pulsa «¿Has olvidado la contraseña?». Usuario: ${username}. Código: ${code}\nSirve una vez y caduca en 24 horas.`;

function Invites() {
  const { data, error, reload } = useRemote<Invite[]>(listInvites);
  const [created, setCreated] = useState<(Invite & { code: string }) | null>(null);
  const [helping, setHelping] = useState(false);
  const action = useAction();
  const create = (body: Parameters<typeof createInvite>[0]) => action.run(async () => { setCreated(await createInvite(body)); setHelping(false); void reload(); });
  const cancel = async (i: Invite) => {
    try { await cancelInvite(i.id); toast('Código anulado'); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
    void reload();
  };
  return (
    <Section title="Invitaciones">
      <div className="grid gap-3">
        <Button tone="primary" block disabled={action.busy} onClick={() => void create({ kind: 'signup' })}><Plus size={20} strokeWidth={3} />Invitar a alguien</Button>
        <Button block onClick={() => setHelping(true)}>Ayudar a quien no puede entrar</Button>
      </div>
      {!helping && <FormError>{action.error}</FormError>}
      {error && <p className="text-dim">{error.message}</p>}
      <ul className="space-y-2">
        {data?.map((i) => (
          <Row key={i.id} title={i.kind === 'signup' ? 'Invitación sin usar' : `Contraseña nueva para @${i.username}`} detail={`Creada ${day(i.created_at)} · caduca ${day(i.expires_at)}`}
            action={<Button tone="danger" onClick={() => void cancel(i)}>Anular</Button>} />
        ))}
      </ul>
      {helping && <HelpSheet busy={action.busy} error={action.error} onCreate={(username) => void create({ kind: 'reset', username })} onClose={() => { setHelping(false); action.setError(null); }} />}
      {created && (
        <Sheet title={created.kind === 'signup' ? 'Invitación creada' : `Código para @${created.username}`} onClose={() => setCreated(null)}>
          <div className="space-y-4">
            <p className="text-dim">Mándaselo ahora: no se volverá a mostrar. Sirve una vez y caduca en {created.kind === 'signup' ? '7 días' : '24 horas'}.</p>
            <CodeBox code={created.code} message={created.kind === 'signup' ? inviteMessage(created.code) : resetMessage(created.username!, created.code)} />
          </div>
        </Sheet>
      )}
    </Section>
  );
}

function HelpSheet({ busy, error, onCreate, onClose }: { busy: boolean; error: string | null; onCreate: (username: string) => void; onClose: () => void }) {
  const [username, setUsername] = useState('');
  return (
    <Sheet title="Ayudar a entrar" onClose={onClose}>
      <form noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); onCreate(username); }}>
        <p className="text-dim">Para quien ha olvidado la contraseña y también ha perdido su código de recuperación. Asegúrate de que te lo pide esa persona.</p>
        <Field label="Su usuario"><input {...usernameInput} autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <FormError>{error}</FormError>
        <Button tone="primary" block type="submit" disabled={busy || !username.trim()}>Crear código</Button>
      </form>
    </Sheet>
  );
}

// ---------- Salir y borrar ----------

function Leave({ account }: { account: Account }) {
  const [deleting, setDeleting] = useState(false);
  const { busy, error, setError, run } = useAction();
  const leave = async () => {
    if (!(await confirmAction({ title: '¿Cerrar sesión?', text: 'Tus datos se quitan de este dispositivo. Siguen en tu cuenta y vuelven al entrar.', confirm: 'Cerrar sesión' }))) return;
    await run(async () => {
      const result = await logout();
      if (result === 'pending') setError('Aún hay cambios sin subir, así que no se ha borrado nada. Conéctate o vuelve a entrar, y prueba otra vez');
      if (result === 'offline') setError('Sin conexión no se puede cerrar la sesión. Prueba cuando tengas red');
    });
  };
  return (
    <Section title="Salir">
      <div className="grid gap-3">
        <Button block disabled={busy} onClick={() => void leave()}><LogOut size={18} />{busy ? 'Subiendo tus datos…' : 'Cerrar sesión'}</Button>
        {!account.is_admin && <Button tone="danger" block onClick={() => setDeleting(true)}><Trash2 size={18} />Borrar mi cuenta</Button>}
      </div>
      <FormError>{error}</FormError>
      {account.is_admin && <p className="text-sm text-dim">La cuenta del administrador no se puede borrar: nadie podría invitar ni recuperar cuentas.</p>}
      {deleting && <DeleteSheet account={account} onClose={() => setDeleting(false)} />}
    </Section>
  );
}

function DeleteSheet({ account, onClose }: { account: Account; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Sheet title="Borrar mi cuenta" onClose={onClose}>
      <form noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); void run(async () => { await deleteAccount(typed); toast('Cuenta borrada'); }); }}>
        <p className="text-dim">Se borran para siempre tus entrenos, rutinas y ajustes, en el servidor y en este dispositivo. Si quieres conservarlos, antes descárgalos en Ajustes → Tus datos.</p>
        <Field label={`Escribe ${account.username} para confirmar`}><input {...usernameInput} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        <FormError>{error}</FormError>
        <Button tone="danger" block type="submit" disabled={busy || normalizeUsername(typed) !== account.username}>{busy ? 'Borrando…' : 'Borrar para siempre'}</Button>
      </form>
    </Sheet>
  );
}
