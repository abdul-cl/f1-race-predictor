/** The three line colours (CSS variables, so they follow the theme). Any two of them stay easy to
 * tell apart in both themes, colour-blind readers included: checked pair by pair, not only side by
 * side, because lines cross. No palette keeps more than three apart like that, so a chart with more
 * lines uses slots (below). Use them in order and keep a series on its slot when others come and go. */
export const SERIES = [1, 2, 3].map((i) => `var(--color-series-${i})`);

/** Lines a chart can tell apart: the three colours solid, then the same three dashed, so any two
 * lines differ in colour or in pattern. */
export const SLOTS = 6;

/** How the line in a slot is drawn. */
export const lineStyle = (slot: number) => ({ colour: SERIES[slot % SERIES.length], dashed: slot >= SERIES.length });

/** Who was on a chart last time, and the colour slot each driver has had. */
export interface Slots {
  shown: string[];
  slot: Record<string, number>;
}

/**
 * Colour slots that follow the driver, not the ranking, so a line keeps its colour when a new run
 * reshuffles the order. Everyone still on the chart keeps their slot; a driver coming back gets theirs
 * again if it's free; newcomers take the free slots in order. The first time, that's rank order.
 * At most `n` drivers get a slot (one per palette colour: a palette is never cycled).
 */
export function keepSlots(prev: Slots | null, ids: string[], n: number): Slots {
  const shown = ids.slice(0, n);
  const slot = { ...(prev?.slot ?? {}) };
  const before = new Set(prev?.shown ?? []);
  const taken = new Set<number>();
  const placed = new Set<string>();
  const claim = (id: string) => {
    const s = slot[id];
    if (s == null || s >= n || taken.has(s)) return;
    taken.add(s);
    placed.add(id);
  };
  shown.filter((id) => before.has(id)).forEach(claim); // still on the chart: never repainted
  shown.filter((id) => !placed.has(id)).forEach(claim); // back again: their old colour, if it's free
  let free = 0;
  for (const id of shown) {
    if (placed.has(id)) continue;
    while (taken.has(free)) free++;
    slot[id] = free;
    taken.add(free);
  }
  return { shown, slot };
}
