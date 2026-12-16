import { useSetting } from '../../data/queries';
import { fmtNum } from '../../lib/format';
import { PLATE_COLORS, platesPerSide } from '../../lib/training';
import { Sheet } from '../../components/ui';

/** Discos que hay que poner a cada lado de la barra. */
export function PlateSheet({ total, bar, onClose }: { total: number; bar: number; onClose: () => void }) {
  const available = useSetting<number[]>('plates', [25, 20, 15, 10, 5, 2.5, 1.25]);
  const result = platesPerSide(total, bar, available);

  return (
    <Sheet title="Discos" onClose={onClose}>
      <p className="num text-5xl">{fmtNum(total)} kg</p>
      <p className="mt-1 text-dim">Barra de {fmtNum(bar)} kg</p>
      {!result ? (
        <p className="mt-6 text-plate-red">El peso es menor que el de la barra.</p>
      ) : (
        <>
          <p className="mt-6 text-sm font-semibold text-dim">A cada lado</p>
          <div className="mt-2 flex min-h-24 items-center gap-1.5">
            {result.plates.length === 0 && <span className="text-dim">Solo la barra</span>}
            {result.plates.map((p, i) => (
              <span
                key={i}
                className="num grid place-items-center rounded-md text-lg text-black"
                style={{ background: PLATE_COLORS[p] ?? '#9aa0a9', width: 30 + Math.min(p, 25) * 0.6, height: 40 + Math.min(p, 25) * 3.2 }}
              >
                {fmtNum(p)}
              </span>
            ))}
          </div>
          {result.remainder > 0 && (
            <p className="mt-4 rounded-xl bg-plate-red/15 p-3 text-plate-red">
              Con tus discos faltan {fmtNum(result.remainder)} kg para llegar exacto. Puedes cambiar los discos que tienes en Ajustes.
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}
