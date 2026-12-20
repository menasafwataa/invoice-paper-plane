import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/inventory.tsx"), "utf8");

describe("شاشة المخزون ما تعيدش رسم ٣٩٠ صف مع كل حرف", () => {
  it("الصف مكوّن محفوظ (memo) ومش بيتعمل جوه الـmap", () => {
    expect(src).toContain("const StockRow = memo(function StockRow({");
    expect(src).toContain("<StockRow");
    expect(src).not.toContain("const isLow = isLowStock(p);\n          return (");
  });

  it("المعالجات مستقرة، مش arrow جديد لكل صف في كل رندر", () => {
    expect(src).toContain("onCount={onRowCount}");
    expect(src).toContain("onUnit={onRowUnit}");
    expect(src).toContain("const onRowCount = useCallback(");
    expect(src).toContain("const onRowUnit = useCallback(");
  });

  it("القوايم المشتقة بتتحسب مرة، مش مع كل رندر", () => {
    expect(src).toContain("const filtered = useMemo(");
    expect(src).toContain("const low = useMemo(");
    expect(src).toContain("const stockCounts = useMemo(");
    expect(src).toContain("const value = useMemo(");
    expect(src).toContain("const uncostedStock = useMemo(");
    expect(src).toContain("const uncostedShown = useMemo(");
  });
});
