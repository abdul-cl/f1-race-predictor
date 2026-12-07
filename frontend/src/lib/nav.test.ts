import { describe, expect, it } from "vitest";

import { LINKS } from "./nav";

describe("the pages in the menu", () => {
  it("puts Rewind right after Championship, pointing at the season review", () => {
    const at = LINKS.findIndex((l) => l.label === "Rewind");
    expect(at).toBe(LINKS.findIndex((l) => l.label === "Championship") + 1);
    expect(LINKS[at].to).toBe("/season");
    expect(LINKS[at].note).toBe("How sure the model was, race by race");
  });

  it("keeps every page the menu already had, in order", () => {
    expect(LINKS.filter((l) => l.label !== "Rewind").map((l) => l.label)).toEqual([
      "Race",
      "Qualifying",
      "Grid Lab",
      "Championship",
      "Simulator",
      "Drivers",
      "How it works",
    ]);
  });
});
