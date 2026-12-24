import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { stockFiguresPending } from "./pending";

/**
 * **عيب ٣٥٩: «متوفر: ٠» على كل صنف** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الرصيد المعروض = المخزّن + حركة المستندات. لما مستندات الجهاز تكون فاضية وقايمة السيرفر لسه
 * بتتحمّل، الحساب بيرجع صفر لكل صنف — رقم كدبة، مش «مش معروف». الشاشة لازم تقول «المخزون لسه
 * بيتحمّل» لحد ما الرقم يوصل.
 */
describe("المخزون قبل ما يوصل الرقم", () => {
  it("جهاز فاضي + السيرفر لسه = لسه بيتحمّل", () => {
    expect(stockFiguresPending(0, true)).toBe(true);
  });
  it("فيه مستندات على الجهاز = الرقم معروف، مفيش انتظار", () => {
    expect(stockFiguresPending(3, true)).toBe(false);
  });
  it("السيرفر ردّ (ولو بقايمة فاضية) = الرقم معروف: صفر حقيقي مش انتظار", () => {
    expect(stockFiguresPending(0, false)).toBe(false);
  });
  it("شاشة الفاتورة بتقولها بالكلام بدل «متوفر: ٠»", () => {
    const src = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");
    expect(src).toContain("المخزون لسه بيتحمّل");
    expect(src).toContain("useStockFiguresPending");
  });
});
