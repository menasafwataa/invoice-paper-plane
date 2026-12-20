import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس حذف فاتورة عليها مرتجع (٢٠ ديسمبر ٢٠٢٦، مينا: «حذف مستند ليه مرتجع ما يتمنعش — يسأل ويوضح،
 * وبعد التأكيد يمسح المرتجع معاه»).
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
const from = src.indexOf("const doDelete = async");
const end = src.indexOf("const deleteText", from);
const doDelete = src.slice(from, end > from ? end : src.length);

describe("حذف الفاتورة مع مرتجعها", () => {
  it("مفيش منع من أول دوسة", () => {
    // الرفض القديم (اللي كان بيوقف الحذف قبل أي محاولة) اتشال. نص الخطأ فضل كاحتياط
    // لو السيرفر هو اللي رفض — وده مش منع من عندنا.
    expect(doDelete).not.toContain("if (hasReturns) {");
    expect(stripComments(src)).not.toContain('hasReturns ? toast.error');
  });

  it("المرتجعات المحفوظة بتتمسح قبل الفاتورة", () => {
    const returnsLoop = doDelete.indexOf("for (const ret of returns)");
    const queuedLoop = doDelete.indexOf("for (const ret of queuedReturns)");
    // حذف الفاتورة نفسه: نفس العملية بس على `invoice.id`، وهو آخر واحد في الترتيب.
    const invoiceDelete = doDelete.lastIndexOf('args: { id: invoice.id');
    expect(returnsLoop).toBeGreaterThan(-1);
    expect(queuedLoop).toBeGreaterThan(returnsLoop);
    expect(invoiceDelete).toBeGreaterThan(queuedLoop);
  });

  it("المرتجع اللي لسه على الجهاز بيتشال من الطابور", () => {
    expect(doDelete).toContain("await discardPending(");
  });

  it("التأكيد بيقول إن المرتجعات هتتمسح معاها", () => {
    expect(src).toContain("عليها {n} مرتجع — هيتمسحوا معاها كمان.");
  });
});
