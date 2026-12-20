import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **قاعدة واحدة: في الوضع المحلي مفيش «مستني يتبعت» ولا «مستني ينزل» ولا «ناقص»**
 * (٢٠ ديسمبر ٢٠٢٦، مينا).
 *
 * المكان الوحيد اللي بيتحدد فيه ده `showsQueueWords()` في `local-only.ts`. كل شاشة فيها نص من النوع
 * ده لازم تعدّي عليه — الشاشة اللي بتقول للمستخدم إن حاجة مستنية وهو مش مستني حاجة بتقنعه إن
 * البرنامج بايظ.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("نصوص «مستني» في الوضع المحلي", () => {
  it("القاعدة في مكان واحد", () => {
    const lib = read("src/lib/local-only.ts");
    expect(lib).toContain("export function showsQueueWords(): boolean {");
    expect(lib).toContain("return !isLocalOnly();");
  });

  it("الأصناف: بادج «بانتظار الإرسال» محكوم بالوضع", () => {
    expect(read("src/routes/_authenticated/products.tsx")).toContain("isPendingProduct(p) && !isLocalOnly()");
  });

  it("الأطراف: البادج وعدّاد «لسه ما اترفعش» محكومين", () => {
    const parties = read("src/routes/_authenticated/parties.tsx");
    expect(parties).toContain("(p as PendingParty).pending && showsQueueWords()");
    expect(parties).toContain("pendingDocs > 0 && showsQueueWords()");
  });

  it("المخازن والطلبيات: «هتتبعت» محكوم", () => {
    expect(read("src/routes/_authenticated/warehouses.tsx")).toContain("tr.pending && showsQueueWords()");
    expect(read("src/routes/_authenticated/orders.tsx")).toContain("pendingIds.has(o.id) && showsQueueWords()");
  });

  it("رسائل الحفظ ما بتوعدش بإرسال في الوضع المحلي", () => {
    for (const p of [
      "src/routes/_authenticated/pricing.tsx",
      "src/routes/_authenticated/price-lists.tsx",
      "src/routes/_authenticated/orders.tsx",
      "src/routes/_authenticated/settings.tsx",
    ]) {
      expect(read(p), p).toContain("showsQueueWords()");
    }
  });

  it("شاشة الفواتير والرئيسية (اتعملوا قبل كده) لسه محكومين", () => {
    expect(read("src/routes/_authenticated/invoices.tsx")).toContain('"pending" in inv && !isLocalOnly()');
    expect(read("src/routes/_authenticated/index.tsx")).toContain("pendingDocs > 0 && !isLocalOnly()");
  });
});
