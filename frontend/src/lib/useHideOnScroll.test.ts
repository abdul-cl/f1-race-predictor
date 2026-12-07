import { describe, expect, it } from "vitest";

import { nextHeaderHidden } from "./useHideOnScroll";

describe("nextHeaderHidden: the header slides away going down and comes back going up", () => {
  it("stays shown within the first 120px, even when scrolling down", () => {
    expect(nextHeaderHidden({ hidden: false, lastY: 0 }, 100).hidden).toBe(false);
  });

  it("hides when scrolling down past 120px", () => {
    expect(nextHeaderHidden({ hidden: false, lastY: 200 }, 260)).toEqual({ hidden: true, lastY: 260 });
  });

  it("shows again on a real scroll up", () => {
    expect(nextHeaderHidden({ hidden: true, lastY: 900 }, 880)).toEqual({ hidden: false, lastY: 880 });
  });

  it("ignores moves under 4px and keeps where it measured from", () => {
    expect(nextHeaderHidden({ hidden: true, lastY: 500 }, 498)).toEqual({ hidden: true, lastY: 500 });
  });

  it("shows after a jump back to the top", () => {
    expect(nextHeaderHidden({ hidden: true, lastY: 2000 }, 0)).toEqual({ hidden: false, lastY: 0 });
  });
});
