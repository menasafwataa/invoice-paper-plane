import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The draft's first lines are built in a useState initializer, which runs during the first render.
 * Anything that initializer calls has to already exist at that moment: a `const` declared further
 * down the same function is still uninitialised, and calling it throws
 * «Cannot access 'x' before initialization» — which took the whole invoice screen down with the
 * route error boundary when editing an invoice or starting a return.
 *
 * This test is about declaration order, because that is the bug.
 */
const SOURCE = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");

function indexOf(needle: string): number {
  const at = SOURCE.indexOf(needle);
  expect(at, `${needle} is missing from new-invoice.tsx`).toBeGreaterThan(-1);
  return at;
}

describe("invoice draft initializer", () => {
  const draftAt = indexOf("const [items, setItems] = useState<InvoiceItem[]>(() => {");

  it("builds its lines from cost helpers that are declared above it", () => {
    expect(indexOf("const costByProduct = useMemo(")).toBeLessThan(draftAt);
    expect(indexOf("const freezeCost = (")).toBeLessThan(draftAt);
  });

  it("does not call freezeCost before the draft exists in the source", () => {
    const firstCall = SOURCE.indexOf("freezeCost(it.product_id");
    expect(firstCall).toBeGreaterThan(-1);
    expect(indexOf("const freezeCost = (")).toBeLessThan(firstCall);
  });
});
