import { beforeEach, describe, expect, it, vi } from "vitest";
const notes: Array<{ screen: string; text: string }> = [];
vi.mock("./screen-cost", () => ({
  noteScreenCost: (screen: string, text: string) => notes.push({ screen, text }),
}));
import { renderTrace, SLOW_RENDER_MS } from "./render-trace";

beforeEach(() => {
  notes.length = 0;
});

describe("step timings for a slow render", () => {
  it("writes every step only when the render went over the limit", () => {
    const fast = renderTrace("new-invoice");
    fast.mark("parties");
    fast.mark("prices");
    fast.flush(SLOW_RENDER_MS - 1);
    expect(notes).toEqual([]);

    const slow = renderTrace("new-invoice");
    slow.mark("parties");
    slow.mark("invoices+lines");
    slow.mark("prices");
    slow.flush(7022);
    expect(notes.length).toBe(1);
    const text = notes[0]!.text;
    // الخطوات كلها موجودة، وكل واحدة معاها وقتها بالمللي.
    expect(text).toContain("رسم بطيء 7022ms");
    expect(text).toContain("parties");
    expect(text).toContain("invoices+lines");
    expect(text).toContain("prices");
    expect(text).toMatch(/parties \d+/);
    expect(notes[0]!.screen).toBe("new-invoice");
  });

  it("a render with no steps writes nothing, so an empty line never reaches the log", () => {
    const rt = renderTrace("new-invoice");
    rt.flush(9000);
    expect(notes).toEqual([]);
  });
});
