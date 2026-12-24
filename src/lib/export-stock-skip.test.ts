import { describe, expect, it } from "vitest";
import { exportStockSkipIds } from "./backup";

/**
 * **رقم المخزون في الملف = رقم الشاشة** (٢٤ ديسمبر ٢٠٢٦).
 *
 * لما كتابة الكمية شغالة، حركة المستندات اللي بعد السقف بقت جوّه `products.qty`، فلازم تتشال من
 * الحساب — زي ما الشاشة بتعمل بالحرف. من غير كده الملف بيطلع برقم مضاعف.
 */
const cut = Date.parse("2026-12-24T03:00:00+02:00");
const doc = (id: string, at: string) => ({ id, created_at: at });

describe("exportStockSkipIds", () => {
  it("الكتابة شغالة: مستند بعد السقف بيتشال، واللي قبله بيتحسب", () => {
    const skip = exportStockSkipIds({
      applyStockOnSave: true,
      cutover: cut,
      saved: [doc("before", "2026-12-24T02:00:00+02:00"), doc("after", "2026-12-24T04:00:00+02:00")],
      queuedIds: [],
    });
    expect(skip.has("after")).toBe(true);
    expect(skip.has("before")).toBe(false);
  });

  it("الطابور دايماً بيتشال — حركته بتتحسب من `applyPendingStock` مش من المستندات", () => {
    const skip = exportStockSkipIds({
      applyStockOnSave: true,
      cutover: cut,
      saved: [],
      queuedIds: ["q1", "q2"],
    });
    expect(skip.has("q1")).toBe(true);
    expect(skip.has("q2")).toBe(true);
  });

  it("الكتابة مقفولة: مفيش مستند بيتشال، كل حركة بتتحسب من المستندات", () => {
    const skip = exportStockSkipIds({
      applyStockOnSave: false,
      cutover: cut,
      saved: [doc("after", "2026-12-24T04:00:00+02:00")],
      queuedIds: ["q1"],
    });
    expect(skip.has("after")).toBe(false);
    expect(skip.has("q1")).toBe(true);
  });

  it("مفيش سقف على الجهاز: مفيش مستند بيتشال", () => {
    const skip = exportStockSkipIds({
      applyStockOnSave: true,
      cutover: null,
      saved: [doc("after", "2026-12-24T04:00:00+02:00")],
      queuedIds: [],
    });
    expect(skip.size).toBe(0);
  });
});
