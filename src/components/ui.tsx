import { Check, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { fmtNum, parseNum } from '../lib/format';
import { createStore } from '../lib/store';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

// ---------- Botones ----------

type Tone = 'primary' | 'plain' | 'danger' | 'ghost';
const TONES: Record<Tone, string> = {
  primary: 'bg-plate-yellow text-black active:brightness-90',
  plain: 'bg-raised text-ink active:bg-line',
  danger: 'bg-plate-red/15 text-plate-red active:bg-plate-red/25',
  ghost: 'text-dim active:text-ink',
};

export function Button({ tone = 'plain', block, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; block?: boolean }) {
  return (
    <button
      {...props}
      className={cx('inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 font-bold disabled:opacity-40', TONES[tone], block && 'w-full', className)}
    />
  );
}

export function IconButton({ label, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button aria-label={label} {...props} className={cx('grid size-11 place-items-center rounded-full text-dim active:bg-raised active:text-ink disabled:opacity-40', className)} />;
}

// ---------- Contador con + y − grandes ----------

interface StepperProps {
  value: number | null;
  onChange: (value: number | null) => void;
  step: number;
  min?: number;
  max?: number;
  unit?: string;
  label: string;
  /** Número grande (serie activa) o compacto */
  big?: boolean;
  /** Valor de partida al pulsar + si está vacío */
  from?: number;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export function Stepper({ value, onChange, step, min = 0, max = 9999, unit, label, big, from = 0 }: StepperProps) {
  const latest = useRef({ value, onChange, step, min, max, from });
  latest.current = { value, onChange, step, min, max, from };
  const hold = useRef<{ wait?: ReturnType<typeof setTimeout>; repeat?: ReturnType<typeof setInterval> }>({});
  const [text, setText] = useState<string | null>(null);

  const bump = (direction: 1 | -1) => {
    const c = latest.current;
    const base = c.value ?? c.from;
    // El primer toque sobre un campo vacío lo deja en el valor de partida, sin saltarse un escalón
    const next = c.value === null && direction === 1 ? c.from || c.step : base + direction * c.step;
    c.onChange(Math.min(c.max, Math.max(c.min, round(next))));
  };
  const stop = () => { clearTimeout(hold.current.wait); clearInterval(hold.current.repeat); };
  useEffect(() => stop, []);
  const press = (direction: 1 | -1) => (e: React.PointerEvent) => {
    e.preventDefault();
    stop();
    bump(direction);
    hold.current.wait = setTimeout(() => { hold.current.repeat = setInterval(() => bump(direction), 110); }, 420);
  };

  const commit = () => {
    if (text !== null) {
      const n = parseNum(text);
      onChange(n === null ? null : Math.min(max, Math.max(min, round(n))));
    }
    setText(null);
  };

  const round_ = big ? 'size-16' : 'size-12';
  const button = (direction: 1 | -1) => (
    <button
      type="button"
      aria-label={`${direction > 0 ? 'Más' : 'Menos'} ${label}`}
      onPointerDown={press(direction)}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      className={cx('grid shrink-0 place-items-center rounded-2xl bg-raised text-ink active:bg-line', round_)}
    >
      {direction > 0 ? <Plus size={big ? 30 : 22} strokeWidth={3} /> : <Minus size={big ? 30 : 22} strokeWidth={3} />}
    </button>
  );

  return (
    <div className="flex items-center gap-2">
      {button(-1)}
      <label className="relative min-w-0 flex-1 text-center">
        <input
          aria-label={label}
          inputMode="decimal"
          enterKeyHint="done"
          value={text ?? (value === null ? '' : fmtNum(value, 2))}
          placeholder="0"
          onFocus={(e) => { setText(value === null ? '' : fmtNum(value, 2)); e.currentTarget.select(); }}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className={cx('num w-full bg-transparent text-center placeholder:text-faint focus:outline-none', big ? 'text-6xl leading-none' : 'text-3xl')}
        />
        {unit && <span className="block text-xs font-semibold text-dim">{unit}</span>}
      </label>
      {button(1)}
    </div>
  );
}

// ---------- Selector entre pocas opciones ----------

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl bg-raised p-1">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx('min-h-10 flex-1 rounded-lg px-2 text-sm font-bold', o.value === value ? 'bg-line text-ink' : 'text-dim')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Campos de formulario ----------

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-dim">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  );
}

export const inputClass = 'min-h-12 w-full rounded-xl bg-raised px-4 text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-plate-blue';

/** Campo numérico de formulario (series, descanso…): acepta coma, vacío = sin valor */
export function NumberInput({ value, onChange, label, unit, placeholder }: { value: number | null; onChange: (v: number | null) => void; label: string; unit?: string; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="relative">
      <input
        aria-label={label}
        inputMode="decimal"
        value={text ?? (value === null ? '' : fmtNum(value, 2))}
        placeholder={placeholder ?? '–'}
        onFocus={(e) => { setText(value === null ? '' : fmtNum(value, 2)); e.currentTarget.select(); }}
        onChange={(e) => { setText(e.target.value); const n = parseNum(e.target.value); if (n !== null || e.target.value === '') onChange(n); }}
        onBlur={() => setText(null)}
        className={cx(inputClass, unit && 'pr-12')}
      />
      {unit && <span className="pointer-events-none absolute inset-y-0 right-4 grid place-items-center text-sm text-dim">{unit}</span>}
    </div>
  );
}

export function Check_({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="checkbox" aria-checked={checked} onClick={() => onChange(!checked)} className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-surface px-4 text-left">
      <span className={cx('grid size-6 place-items-center rounded-md border-2', checked ? 'border-plate-yellow bg-plate-yellow text-black' : 'border-faint')}>{checked && <Check size={16} strokeWidth={4} />}</span>
      <span className="font-semibold">{label}</span>
    </button>
  );
}

// ---------- Hoja inferior y pantalla completa ----------

export function Sheet({ title, onClose, children, tall }: { title: string; onClose: () => void; children: ReactNode; tall?: boolean }) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/70" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={cx('sheet-in pb-safe flex flex-col rounded-t-3xl bg-surface', tall ? 'h-[88dvh]' : 'max-h-[88dvh]')}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <h2 className="text-lg font-extrabold">{title}</h2>
          <IconButton label="Cerrar" onClick={onClose}><X size={22} /></IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
      </div>
    </div>
  );
}

export function Page({ title, onBack, right, children, backLabel = 'Volver' }: { title: string; onBack?: () => void; right?: ReactNode; children: ReactNode; backLabel?: string }) {
  return (
    <div className="flex h-full flex-col bg-bg">
      <header className="pt-safe flex items-center gap-1 border-b border-line px-2 pb-2">
        {onBack && <IconButton label={backLabel} onClick={onBack}><span aria-hidden className="text-2xl leading-none">‹</span></IconButton>}
        <h1 className={cx('min-w-0 flex-1 truncate text-xl font-extrabold', !onBack && 'px-3')}>{title}</h1>
        {right}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid place-items-center px-8 py-16 text-center">
      <div>
        <p className="text-lg font-extrabold">{title}</p>
        {children && <div className="mt-2 text-dim">{children}</div>}
      </div>
    </div>
  );
}

// ---------- Confirmaciones ----------

interface ConfirmRequest { title: string; text?: string; confirm: string; danger?: boolean; resolve: (ok: boolean) => void }
const confirmStore = createStore<ConfirmRequest | null>(null);

export const confirmAction = (opts: Omit<ConfirmRequest, 'resolve'>) =>
  new Promise<boolean>((resolve) => confirmStore.set({ ...opts, resolve }));

export function ConfirmHost() {
  const req = confirmStore.use();
  if (!req) return null;
  const close = (ok: boolean) => { confirmStore.set(null); req.resolve(ok); };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-6" onClick={() => close(false)}>
      <div role="alertdialog" aria-label={req.title} onClick={(e) => e.stopPropagation()} className="sheet-in w-full max-w-sm rounded-3xl bg-surface p-5">
        <h2 className="text-lg font-extrabold">{req.title}</h2>
        {req.text && <p className="mt-1 text-dim">{req.text}</p>}
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Button onClick={() => close(false)}>Cancelar</Button>
          <Button tone={req.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{req.confirm}</Button>
        </div>
      </div>
    </div>
  );
}
