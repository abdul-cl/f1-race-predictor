import { describe, expect, it } from "vitest";

import { keepSlots, lineStyle, SERIES, SLOTS } from "./slots";

describe("lineStyle: six lines, any two told apart", () => {
  it("draws the three colours solid, then the same three dashed", () => {
    expect([...Array(SLOTS).keys()].map(lineStyle)).toEqual([
      { colour: SERIES[0], dashed: false },
      { colour: SERIES[1], dashed: false },
      { colour: SERIES[2], dashed: false },
      { colour: SERIES[0], dashed: true },
      { colour: SERIES[1], dashed: true },
      { colour: SERIES[2], dashed: true },
    ]);
  });

  it("only ever uses the three colours that stay apart pair by pair", () => {
    expect(SERIES).toEqual(["var(--color-series-1)", "var(--color-series-2)", "var(--color-series-3)"]);
  });
});

describe("keepSlots: colours follow the driver, not the ranking", () => {
  it("hands out the slots in rank order the first time", () => {
    expect(keepSlots(null, ["ant", "ham", "rus", "lec", "nor"], 6).slot).toEqual({ ant: 0, ham: 1, rus: 2, lec: 3, nor: 4 });
  });

  it("keeps everyone still on the chart on their slot when the order changes", () => {
    const a = keepSlots(null, ["ant", "ham", "rus", "lec", "nor"], 5);
    const b = keepSlots(a, ["ant", "ver", "rus", "ham", "lec"], 5);
    expect(b.slot).toMatchObject({ ant: 0, ham: 1, rus: 2, lec: 3 });
    expect(b.slot.ver).toBe(4); // the slot Norris left: only five colours to go round
    expect(b.shown).toEqual(["ant", "ver", "rus", "ham", "lec"]);
    const c = keepSlots(b, ["ant", "ham", "rus", "lec", "nor"], 5);
    expect(c.slot.nor).toBe(4); // and back to Norris when the order flips back
  });

  it("gives a returning driver their old slot back when it's free", () => {
    const prev = { shown: ["ant", "rus"], slot: { ant: 0, rus: 1, nor: 4 } };
    expect(keepSlots(prev, ["ant", "rus", "nor"], 6).slot.nor).toBe(4);
  });

  it("puts a returning driver on a free slot when theirs has been taken", () => {
    const prev = { shown: ["ant", "ver"], slot: { ant: 0, ver: 1, nor: 1 } };
    const next = keepSlots(prev, ["nor", "ant", "ver"], 6);
    expect(next.slot).toMatchObject({ ant: 0, ver: 1, nor: 2 });
  });

  it("never gives two drivers on one chart the same slot, and never repaints a survivor", () => {
    const pool = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let prev = null as ReturnType<typeof keepSlots> | null;
    for (let run = 0; run < 500; run++) {
      const ids = [...pool].sort(() => rand() - 0.5).slice(0, 5);
      const next = keepSlots(prev, ids, 6);
      const used = ids.map((id) => next.slot[id]);
      expect(new Set(used).size).toBe(ids.length);
      expect(used.every((s) => s >= 0 && s < 6)).toBe(true);
      for (const id of ids) if (prev?.shown.includes(id)) expect(next.slot[id]).toBe(prev.slot[id]);
      prev = next;
    }
  });
});
