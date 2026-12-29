import { describe, expect, it } from "vitest";
import { excessReturnLines, returnFlagLine, returnFlagOf } from "./return-excess";

/**
 * **المرتجع الزيادة: يتسجّل ويتعلّم، ما يترفضش** (٣٠ ديسمبر ٢٠٢٦، قرار مينا).
 */
describe("المرتجع اللي بيزيد عن المباع", () => {
  const sold = [
    { product_id: "p1", qty: 3, unit_factor: 1 },
    { product_id: "p2", qty: 1, unit_factor: 12 },
  ];

  it("مرتجع في الحدود: مفيش علامة", () => {
    expect(returnFlagOf(sold, [{ product_id: "p1", qty: 2, unit_factor: 1 }])).toBeNull();
  });

  it("زيادة في صنف: الكمية المباعة والمرتجعة والزيادة", () => {
    const flag = returnFlagOf(sold, [{ product_id: "p1", qty: 5, unit_factor: 1 }], "2026-12-30T10:00:00Z");
    expect(flag?.items).toEqual([{ product_id: "p1", sold: 3, returned: 5, excess: 2 }]);
    expect(flag?.reason).toContain("2");
  });

  it("الوحدات بتتحول للأساسي: كرتونة (١٢) مقابل قطع", () => {
    // اتباع كرتونة = ١٢ قطعة، واترجعت ٥ قطع ⇒ مفيش زيادة
    expect(excessReturnLines(sold, [{ product_id: "p2", qty: 5, unit_factor: 1 }])).toEqual([]);
    // اترجع ١٥ قطعة ⇒ زيادة ٣
    expect(excessReturnLines(sold, [{ product_id: "p2", qty: 15, unit_factor: 1 }])[0]!.excess).toBe(3);
  });

  it("صنف اترجع وما اتباعش خالص: زيادة بالكامل", () => {
    expect(excessReturnLines(sold, [{ product_id: "p9", qty: 4, unit_factor: 1 }])).toEqual([
      { product_id: "p9", sold: 0, returned: 4, excess: 4 },
    ]);
  });

  it("المرتجعات التراكمية بتتجمع على الأصل", () => {
    const lines = excessReturnLines(sold, [
      { product_id: "p1", qty: 2, unit_factor: 1 },
      { product_id: "p1", qty: 2, unit_factor: 1 },
    ]);
    expect(lines[0]).toEqual({ product_id: "p1", sold: 3, returned: 4, excess: 1 });
  });

  it("السطر اللي بيتقال فيه الزيادة", () => {
    const flag = returnFlagOf(sold, [{ product_id: "p1", qty: 5, unit_factor: 1 }]);
    expect(returnFlagLine(flag)).toContain("الزيادة 2");
    expect(returnFlagLine(null)).toBe("");
  });
});
