import { Copy, Eye, EyeOff, Share } from 'lucide-react';
import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import type { AvatarColor } from '../../../shared/account';
import { Button, cx, IconButton, inputClass } from '../../components/ui';
import { share } from '../../lib/platform';
import { toast } from '../../lib/toast';

export const AVATAR_BG: Record<AvatarColor, string> = { yellow: 'bg-plate-yellow', blue: 'bg-plate-blue', red: 'bg-plate-red', green: 'bg-plate-green' };

export function Avatar({ name, color, big }: { name: string; color: AvatarColor; big?: boolean }) {
  return (
    <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full font-extrabold text-black', AVATAR_BG[color], big ? 'size-16 text-3xl' : 'size-12 text-xl')}>
      {[...name.trim()][0]?.toLocaleUpperCase('es') ?? '?'}
    </span>
  );
}

/** Contraseña con botón para verla: en el móvil es fácil equivocarse. */
export function PasswordField({ label, hint, value, onChange, autoComplete }: {
  label: string; hint?: string; value: string; onChange: (v: string) => void; autoComplete: 'current-password' | 'new-password';
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-dim">{label}</label>
      <div className="relative">
        <input id={id} type={visible ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete}
          autoCapitalize="none" autoCorrect="off" spellCheck={false} className={cx(inputClass, 'pr-14')} />
        <IconButton label={visible ? 'Ocultar contraseña' : 'Ver contraseña'} type="button" onClick={() => setVisible(!visible)} className="absolute right-1 top-0.5">
          {visible ? <EyeOff size={20} /> : <Eye size={20} />}
        </IconButton>
      </div>
      {hint && <p className="mt-1 text-xs text-faint">{hint}</p>}
    </div>
  );
}

/** Atributos de un campo de usuario: sin mayúsculas ni corrector, y reconocible para las contraseñas guardadas */
export const usernameInput: InputHTMLAttributes<HTMLInputElement> = {
  name: 'username', autoComplete: 'username', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, className: inputClass,
};

export function FormError({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="rounded-xl bg-plate-red/15 p-3 font-semibold text-plate-red">{children}</p> : null;
}

/** Un envío a la vez, con su error en palabras. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Algo ha fallado. Prueba otra vez');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

/** Datos que solo están en el servidor: se piden al abrir la pantalla. */
export function useRemote<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = async () => {
    try { setData(await load()); setError(null); } catch (e) { setError(e); }
  };
  useEffect(() => { void reload(); }, []);
  return { data, error: error as Error | null, reload };
}

/** Código para guardar o mandar. Se ve una sola vez. */
export function CodeBox({ code, message }: { code: string; message: string }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); toast('Código copiado'); } catch { toast('Mantén pulsado el código para copiarlo', { tone: 'error' }); }
  };
  const send = async () => { if ((await share(message)) === 'copied') toast('Mensaje copiado'); };
  return (
    <div className="rounded-2xl bg-raised p-4">
      <p data-testid="code" className="num select-text text-center text-3xl text-plate-yellow">{code}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button onClick={() => void copy()} className="bg-line!"><Copy size={18} />Copiar</Button>
        <Button onClick={() => void send()} className="bg-line!"><Share size={18} />Compartir</Button>
      </div>
    </div>
  );
}
