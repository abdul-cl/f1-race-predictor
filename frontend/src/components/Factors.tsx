import type { Factor } from "../lib/api";

/**
 * What pushes a driver up or down compared with an average car in the same race: each group of
 * inputs is swapped for the field average and the change in the driver's rating is the factor.
 * Right of the centre line = helps, left = holds them back. Direction and sign carry the
 * meaning, so colour is only a second cue.
 */
export function Factors({ factors, max }: { factors: Factor[]; max?: number }) {
  const shown = factors.filter((f) => Math.abs(f.value) >= 0.02).slice(0, 6);
  const m = max ?? Math.max(0.3, ...shown.map((f) => Math.abs(f.value)));
  if (!shown.length) return <p className="text-sm text-asphalt-400">Nothing stands out: this driver is close to the field average on every factor.</p>;
  return (
    <div>
      <div className="mb-2 grid grid-cols-[9.5rem_1fr_1fr] text-xs text-asphalt-500">
        <span />
        <span className="pr-2 text-right">holds back</span>
        <span className="pl-2">helps</span>
      </div>
      <ul className="space-y-1.5">
        {shown.map((f) => {
          const w = (Math.min(Math.abs(f.value), m) / m) * 100;
          const up = f.value > 0;
          return (
            <li key={f.factor} className="grid grid-cols-[9.5rem_1fr_1fr] items-center text-sm">
              <span className="truncate pr-3 text-asphalt-300">{f.factor}</span>
              <span className="flex h-3 justify-end border-r border-asphalt-500">
                {!up && <span className="h-full rounded-l-[3px] bg-kerb/80" style={{ width: `${w}%` }} />}
              </span>
              <span className="flex h-3 items-center">
                {up && <span className="h-full rounded-r-[3px] bg-green/80" style={{ width: `${w}%` }} />}
                <span className="tnum ml-2 text-xs text-asphalt-400">
                  {up ? "+" : "−"}
                  {Math.abs(f.value).toFixed(2)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
