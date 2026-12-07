import { afterEach, describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { servedCopiesSnapshot, markServedFromDevice, resetServedCopies } from "./offline-cache";
import { useServedSavedAt } from "./offline-status";

/**
 * useSyncExternalStore reads the snapshot during render and again after every commit, and compares
 * the two by identity. A snapshot that builds a new array on every call therefore re-renders for
 * ever: React stops it with «Maximum update depth exceeded» (#185), which is what the screen that
 * converts an order into an invoice showed as «تعذر تحميل الصفحة» on the tap.
 */
describe("the device-copy snapshot", () => {
  afterEach(() => resetServedCopies());

  it("hands back the same array until something changes", () => {
    markServedFromDevice("products", 1_700_000_000_000);
    const first = servedCopiesSnapshot();
    const second = servedCopiesSnapshot();
    expect(second).toBe(first);
    expect(first).toEqual([{ key: "products", savedAt: 1_700_000_000_000 }]);
  });

  it("builds a new one after a copy is marked", () => {
    markServedFromDevice("products", 1_700_000_000_000);
    const first = servedCopiesSnapshot();
    markServedFromDevice("invoices", 1_700_000_000_500);
    const second = servedCopiesSnapshot();
    expect(second).not.toBe(first);
    expect(second.map((c) => c.key)).toEqual(["products", "invoices"]);
  });

  it("does not re-render for ever on a screen that asks when its copy was saved", () => {
    markServedFromDevice("products", 1_700_000_000_000);
    function Probe() {
      const savedAt = useServedSavedAt("products");
      return <span>{String(savedAt)}</span>;
    }
    let view!: ReturnType<typeof render>;
    act(() => {
      view = render(<Probe />);
    });
    // The loop threw before this line: React's nested-update limit is 50 renders.
    expect(view.container.textContent).toBe("1700000000000");
  });
});
