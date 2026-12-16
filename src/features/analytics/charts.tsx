/**
 * Gráficas en SVG propio, sin librerías. Reglas: marcas finas (barras ≤ 24 px con la punta
 * redondeada, líneas de 2 px, puntos de 8 px con aro del color del fondo), una sola escala,
 * valor al tocar (no en cada punto) y tabla oculta para lectores de pantalla.
 */
import { useId, useState } from 'react';
import { fmtNum } from '../../lib/format';
import { cx } from '../../components/ui';

export interface Point { label: string; value: number; detail?: string }
export interface RefLine { value: number; label: string }

const W = 360;
const PAD = { l: 38, r: 10, t: 10, b: 24 };

/** Máximo "redondo" por encima del dato: 0, ¼, ½, ¾ y tope legibles */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

const tick = (n: number) => (n >= 10_000 ? `${fmtNum(n / 1000, 1)}K` : fmtNum(n, n < 10 && n % 1 ? 1 : 0));

function Axes({ max, height, refs, plotW }: { max: number; height: number; refs?: RefLine[]; plotW: number }) {
  const h = height - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + h - (v / max) * h;
  return (
    <g>
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(max * f)} y2={y(max * f)} stroke="var(--color-line)" strokeWidth={1} />
          <text x={PAD.l - 6} y={y(max * f) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)" className="num">{tick(max * f)}</text>
        </g>
      ))}
      {refs?.map((r) => (
        <g key={r.label}>
          <line x1={PAD.l} x2={PAD.l + plotW} y1={y(r.value)} y2={y(r.value)} stroke="var(--color-dim)" strokeWidth={1.5} strokeDasharray="6 4" />
          <text x={W - PAD.r} y={y(r.value) - 4} textAnchor="end" fontSize={11} fill="var(--color-dim)">{r.label}</text>
        </g>
      ))}
    </g>
  );
}

function xLabels(data: Point[], xAt: (i: number) => number, height: number) {
  const n = data.length;
  const show = n <= 6 ? data.map((_, i) => i) : [...new Set([0, Math.floor((n - 1) / 2), n - 1])];
  return show.map((i) => (
    <text key={i} x={xAt(i)} y={height - 6} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} fontSize={11} fill="var(--color-dim)">{data[i]!.label}</text>
  ));
}

function Readout({ point, unit }: { point: Point | undefined; unit: string }) {
  return (
    <p className="mb-1 min-h-[2.5rem] text-sm text-dim" aria-live="polite">
      {point ? (<><span className="num text-3xl text-ink">{fmtNum(point.value, 1)}</span> <span className="font-semibold">{unit}</span> · {point.label}{point.detail ? ` · ${point.detail}` : ''}</>) : 'Toca una barra para ver su valor'}
    </p>
  );
}

function Table({ caption, data, unit }: { caption: string; data: Point[]; unit: string }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr><th>Dato</th><th>{unit}</th></tr></thead>
      <tbody>{data.map((d, i) => <tr key={i}><td>{d.label}</td><td>{fmtNum(d.value, 1)}</td></tr>)}</tbody>
    </table>
  );
}

export function BarChart({ data, caption, unit, refs, color = 'var(--color-plate-blue)', height = 170 }: { data: Point[]; caption: string; unit: string; refs?: RefLine[]; color?: string; height?: number }) {
  const [picked, setPicked] = useState<number | null>(null);
  const idx = picked !== null && picked < data.length ? picked : data.length - 1;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value), ...(refs ?? []).map((r) => r.value)));
  const plotW = W - PAD.l - PAD.r;
  const h = height - PAD.t - PAD.b;
  const slot = plotW / Math.max(1, data.length);
  const bw = Math.min(24, Math.max(2, slot - 2));
  const xAt = (i: number) => PAD.l + slot * i + slot / 2;

  if (!data.length) return <p className="py-8 text-center text-dim">Sin datos en este periodo.</p>;
  return (
    <figure>
      <Readout point={data[idx]} unit={unit} />
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={caption} className="w-full">
        <Axes max={max} height={height} refs={refs} plotW={plotW} />
        {data.map((d, i) => {
          const bh = Math.max(d.value > 0 ? 2 : 0, (d.value / max) * h);
          const x = xAt(i) - bw / 2;
          const y = PAD.t + h - bh;
          const r = Math.min(4, bh, bw / 2);
          return (
            <g key={i} onClick={() => setPicked(i)} style={{ cursor: 'pointer' }}>
              <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={h + PAD.b} fill="transparent" />
              {bh > 0 && <path d={`M${x},${y + bh} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${y + bh} Z`} fill={color} opacity={i === idx ? 1 : 0.55} />}
            </g>
          );
        })}
        {xLabels(data, xAt, height)}
      </svg>
      <Table caption={caption} data={data} unit={unit} />
    </figure>
  );
}

export function LineChart({ data, caption, unit, color = 'var(--color-plate-yellow)', height = 190 }: { data: Point[]; caption: string; unit: string; color?: string; height?: number }) {
  const [picked, setPicked] = useState<number | null>(null);
  const uid = useId();
  const idx = picked !== null && picked < data.length ? picked : data.length - 1;
  const hi = Math.max(0, ...data.map((d) => d.value));
  // La escala no tiene por qué empezar en 0: la fuerza sube despacio y se perdería la forma
  const lo = Math.min(...data.map((d) => d.value));
  const span = Math.max(hi - lo, hi * 0.1, 1);
  const min = Math.max(0, Math.floor((lo - span * 0.25) / 5) * 5);
  const top = Math.ceil((hi + span * 0.1) / 5) * 5 || 5;
  const plotW = W - PAD.l - PAD.r;
  const h = height - PAD.t - PAD.b;
  const xAt = (i: number) => PAD.l + (data.length === 1 ? plotW / 2 : (plotW * i) / (data.length - 1));
  const yAt = (v: number) => PAD.t + h - ((v - min) / (top - min)) * h;

  if (!data.length) return <p className="py-8 text-center text-dim">Sin datos de este ejercicio en el periodo.</p>;
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(d.value).toFixed(1)}`).join(' ');
  const slot = plotW / Math.max(1, data.length - 1 || 1);

  return (
    <figure>
      <Readout point={data[idx]} unit={unit} />
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={caption} className="w-full">
        {[0, 0.5, 1].map((f) => {
          const v = min + (top - min) * f;
          return (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={yAt(v)} y2={yAt(v)} stroke="var(--color-line)" strokeWidth={1} />
              <text x={PAD.l - 6} y={yAt(v) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)" className="num">{tick(v)}</text>
            </g>
          );
        })}
        <defs>
          <linearGradient id={uid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.14" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient>
        </defs>
        {data.length > 1 && <path d={`${path} L${xAt(data.length - 1)},${PAD.t + h} L${xAt(0)},${PAD.t + h} Z`} fill={`url(#${uid})`} />}
        <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => (data.length <= 30 || i === idx || i === data.length - 1) && (
          <circle key={i} cx={xAt(i)} cy={yAt(d.value)} r={i === idx ? 6 : 4} fill={color} stroke="var(--color-bg)" strokeWidth={2} />
        ))}
        {data.map((_, i) => (
          <rect key={`hit${i}`} x={xAt(i) - Math.max(slot, 24) / 2} y={PAD.t} width={Math.max(slot, 24)} height={h} fill="transparent" onClick={() => setPicked(i)} style={{ cursor: 'pointer' }} />
        ))}
        {xLabels(data, xAt, height)}
      </svg>
      <Table caption={caption} data={data} unit={unit} />
    </figure>
  );
}

/** Barras horizontales HTML: un nombre, una barra y un único número al final */
export function HBars({ rows, unit, color = 'var(--color-plate-blue)' }: { rows: { id: string; label: string; value: number; text?: string }[]; unit?: string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.id} className="grid grid-cols-[6.5rem_1fr_4rem] items-center gap-2">
          <span className="truncate text-sm font-semibold">{r.label}</span>
          <span className="h-5 rounded-sm bg-surface">
            <span className={cx('block h-5 rounded-r-md')} style={{ width: `${(r.value / max) * 100}%`, background: color, minWidth: r.value > 0 ? 3 : 0 }} />
          </span>
          <span className="num text-right text-lg">{r.text ?? fmtNum(r.value, 0)}{unit ? <span className="text-xs font-semibold text-dim"> {unit}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}
