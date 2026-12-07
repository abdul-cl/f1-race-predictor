// A race or a qualifying session told in two sentences, in the same numbers the dot field shows: out of 100.
import type { QualiPrediction, RacePrediction } from "./api";
import { ordinal } from "./format";

/** Split 100 between drivers by chance, so the counts always add up to 100. Each count is the
 *  usual rounding of the percentage (so "24 in 100" matches the 24% in the table). When those don't
 *  add up to 100, the count closest to rounding the other way gives or takes one, outside the top
 *  three, whose numbers are the ones people read. */
export function inHundred(ps: number[]): number[] {
  const total = ps.reduce((a, b) => a + b, 0) || 1;
  const raw = ps.map((p) => (p / total) * 100);
  const out = raw.map(Math.round);
  const top = new Set(raw.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, i]) => i));
  let diff = 100 - out.reduce((a, b) => a + b, 0);
  while (diff !== 0) {
    const step = diff > 0 ? 1 : -1;
    let pick = -1;
    let gap = -Infinity;
    raw.forEach((v, i) => {
      if (step < 0 && out[i] === 0) return;
      const g = (step > 0 ? v - out[i] : out[i] - v) - (top.has(i) && raw.length > 3 ? 10 : 0);
      if (g > gap) {
        gap = g;
        pick = i;
      }
    });
    if (pick < 0) break;
    out[pick] += step;
    diff -= step;
  }
  return out;
}

type Who = { driver_id: string; name: string; family_name: string; actual_pos?: number | null };

interface Words {
  will: (surname: string, n: number) => string; // "Antonelli wins 45 in 100"
  did: string; // "won"
  before: string; // "Before the race"
  placed: (pos: number) => string; // "finished 3rd"
  none: string; // "didn't finish"
}

function tell<T extends Who>(drivers: T[], chance: (d: T) => number, completed: boolean, w: Words) {
  const counts = inHundred(drivers.map(chance));
  const n = new Map(drivers.map((d, i) => [d.driver_id, counts[i]]));
  const of = (d: T) => {
    const c = n.get(d.driver_id) ?? 0;
    return c ? `${c} in 100` : "less than 1 in 100";
  };
  const byChance = [...drivers].sort((a, b) => chance(b) - chance(a));
  const fav = byChance[0];
  if (!fav) return { headline: "", sub: "" };

  if (completed) {
    const first = drivers.find((d) => d.actual_pos === 1);
    if (first) {
      if (first.driver_id === fav.driver_id) {
        return { headline: `${first.family_name} ${w.did}, as the favourite`, sub: `${w.before} the model gave ${first.name} ${of(first)}.` };
      }
      const favDid = fav.actual_pos ? w.placed(fav.actual_pos) : w.none;
      return { headline: `${first.family_name} ${w.did}, from ${of(first)}`, sub: `${fav.name} was the favourite at ${of(fav)} and ${favDid}.` };
    }
  }

  const named = byChance.slice(1, 3);
  const others = 100 - [fav, ...named].reduce((s, d) => s + (n.get(d.driver_id) ?? 0), 0);
  const parts = named.map((d) => `${d.family_name} ${n.get(d.driver_id) ?? 0}`);
  if (others > 0) parts.push(`everyone else ${others}`);
  return { headline: w.will(fav.family_name, n.get(fav.driver_id) ?? 0), sub: parts.length ? `${parts.join(", ")}.` : "" };
}

export const raceStory = (r: RacePrediction) =>
  tell(r.drivers, (d) => d.p_win, r.mode === "completed", {
    will: (s, n) => `${s} wins ${n} in 100`,
    did: "won",
    before: "Before the race",
    placed: (pos) => `finished ${ordinal(pos)}`,
    none: "didn't finish",
  });

export const qualiStory = (q: QualiPrediction) =>
  tell(q.drivers, (d) => d.p_pole, q.mode === "completed", {
    will: (s, n) => `${s} takes pole ${n} times in 100`,
    did: "took pole",
    before: "Before qualifying",
    placed: (pos) => `qualified ${ordinal(pos)}`,
    none: "didn't set a time",
  });
