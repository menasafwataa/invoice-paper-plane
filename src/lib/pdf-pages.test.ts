import { describe, expect, it } from "vitest";
import { paginate } from "./pdf-pages";

const rows = (n: number, from = 100, step = 40) => Array.from({ length: n }, (_, i) => from + i * step);

describe("paginate", () => {
  it("keeps a short document on one sheet", () => {
    expect(paginate({ total: 900, page: 1000 })).toEqual([{ from: 0, to: 900, header: false }]);
  });

  it("cuts on a row edge instead of through the row", () => {
    const cuts = rows(10);
    const pages = paginate({ total: 500, page: 300, cuts });
    expect(pages[0]).toEqual({ from: 0, to: 300, header: false });
    expect(cuts).toContain(pages[0]!.to);
  });

  it("never ends a sheet in the middle of a row", () => {
    const cuts = rows(30, 100, 37);
    const pages = paginate({ total: 1300, page: 300, cuts });
    for (const p of pages.slice(0, -1)) expect(cuts).toContain(p.to);
  });

  it("keeps the summary block whole", () => {
    const cuts = [...rows(8), 420, 470];
    const pages = paginate({ total: 600, page: 420, cuts, atoms: [[380, 470]] });
    // The cut that would have landed inside the block (420) moved up to the block's top.
    expect(pages[0]!.to).toBe(380);
    expect(pages[1]!.from).toBe(380);
  });

  it("draws the header again on later sheets and shortens them by it", () => {
    const pages = paginate({ total: 2000, page: 1000, header: 120 });
    expect(pages[0]).toEqual({ from: 0, to: 1000, header: false });
    expect(pages[1]).toEqual({ from: 1000, to: 1880, header: true });
    expect(pages[2]).toEqual({ from: 1880, to: 2000, header: true });
  });

  it("cuts a block taller than a sheet rather than looping on it", () => {
    const pages = paginate({ total: 1500, page: 500, atoms: [[100, 1400]] });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[pages.length - 1]!.to).toBe(1500);
  });

  it("falls back to a plain cut when no row edge is near", () => {
    expect(paginate({ total: 500, page: 300, cuts: [10, 20] })[0]!.to).toBe(300);
  });
});
