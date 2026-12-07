import { useEffect, useState } from "react";

import type { Factor } from "../lib/api";
import { reducedMotion } from "../lib/motion";

/** Where all the factors together put a driver, in words. */
function verdict(net: number): string {
  if (net > 0.8) return "well above";
  if (net > 0.2) return "above";
  if (net < -0.8) return "well below";
  if (net < -0.2) return "below";
  return "close to";
}

/**
 * What pushes a driver up or down compared with an average car in the same race: each group of
 * inputs is swapped for the field average and the change in the driver's rating is the factor.
 * Right of the centre line = helps, left = holds them back. Direction and sign carry the meaning,
 * so colour is only a second cue. The bars grow out from the centre line when they appear, one after
 * another, and a line underneath adds them up.
 */
export function Factors({ factors, max, who, compact = false }: { factors: Factor[]; max?: number; who?: string; compact?: boolean }) {
  const shown = factors.filter((f) => Math.abs(f.value) >= 0.02).slice(0, 6);
  const m = max ?? Math.max(0.3, ...shown.map((f) => Math.abs(f.value)));
  const [grown, setGrown] = useState(reducedMotion);
  useEffect(() => {
    if (grown) return;
    const id = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(id);
  }, [grown]);
  if (!shown.length) return <p className="text-sm text-asphalt-400">Nothing stands out: this driver is close to the field average on every factor.</p>;
  const net = factors.reduce((a, f) => a + f.value, 0);
  // compact (in a card): names get a column of their own when the card is wide enough, and sit over
  // their bars when it isn't, so they're never cut short
  const cols = compact ? "grid-cols-2 @min-[18rem]:grid-cols-[9.5rem_1fr_1fr]" : "grid-cols-[9.5rem_1fr_1fr]";
  return (
    <div className={compact ? "@container" : undefined}>
      <div className={`mb-2 grid ${cols} text-xs text-asphalt-500`}>
        <span className={compact ? "hidden @min-[18rem]:block" : undefined} />
        <span className="pr-2 text-right">holds back</span>
        <span className="pl-2">helps</span>
      </div>
      <ul className={compact ? "space-y-3 @min-[18rem]:space-y-1.5" : "space-y-1.5"}>
        {shown.map((f, i) => {
          const w = (Math.min(Math.abs(f.value), m) / m) * 100;
          const up = f.value > 0;
          const bar = {
            width: grown ? `${w}%` : "0%",
            transition: "width 700ms var(--ease-flag)",
            transitionDelay: `${i * 70}ms`,
          };
          return (
            <li key={f.factor} className={`grid ${cols} items-center text-sm`}>
              <span
                className={
                  compact
                    ? "col-span-2 mb-1 leading-tight text-asphalt-300 @min-[18rem]:col-span-1 @min-[18rem]:mb-0 @min-[18rem]:truncate @min-[18rem]:pr-3 @min-[18rem]:leading-normal"
                    : "truncate pr-3 text-asphalt-300"
                }
              >
                {f.factor}
              </span>
              <span className="flex h-3 justify-end border-r border-asphalt-500">
                {!up && <span className="h-full rounded-l-[3px] bg-kerb/80" style={bar} />}
              </span>
              <span className="flex h-3 items-center">
                {up && <span className="h-full rounded-r-[3px] bg-green/80" style={bar} />}
                <span className="sr-only">{up ? "helps" : "holds back"}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-sm text-asphalt-300">
        Added up, these put {who ?? "this driver"} <span className="font-semibold text-paint">{verdict(net)}</span> an average car here.
      </p>
    </div>
  );
}
