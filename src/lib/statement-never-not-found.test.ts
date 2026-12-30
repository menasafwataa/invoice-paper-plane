import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **كشف الحساب ما يقولش «لم يتم العثور على الحساب» لعميل موجود** (١٩ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بترفض تعرض خالص لما صف الطرف مش على الجهاز — والقايمة نفسها هي اللي لسه ما نزلتش.
 * الفرق اللي الشاشة لازم تقوله: **القايمة مش متحمّلة** ≠ **الطرف مش موجود**. رفض العرض أسوأ من
 * رقم ناقص، ومينا بيرجع للكشف ده يتأكد اتحاسب على إيه.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");

describe("كشف الحساب أوفلاين", () => {
  it("بيسأل إذا كانت قايمة الأطراف نازلة", () => {
    expect(SRC).toContain("useNotLoaded(kind)");
    expect(SRC).toContain("partyListMissing");
  });

  it("القايمة مش نازلة ⇒ رسالة «ما نزلتش» وزرار تنزيل، مش «مش موجود»", () => {
    const start = SRC.indexOf("if (!party) {");
    expect(start).toBeGreaterThan(0);
    const block = SRC.slice(start, start + 2000);
    expect(block).toContain("partyListMissing");
    expect(block).toContain("لسه ما نزلتش على الموبايل");
    expect(block).toContain("<DownloadNowButton />");
  });

  it("«مش موجود» لسه موجودة للحالة الحقيقية (طرف متمسوح)", () => {
    /**
     * **النص اتغيّر، والحالة لسه موجودة** (٣٠ ديسمبر ٢٠٢٦): الرسالة بقت «مقدرناش نلاقي الحساب» —
     * أقرب لكلام مينا من «لم يتم العثور على الحساب» الرسمي. الحارس بيثبت الحالة (طرف متمسوح ⇒
     * رسالة «مش لاقيه») مش حرف النص القديم، وإلا كل تحسين في الكلام يكسر تست.
     */
    expect(SRC).toContain('t("مقدرناش نلاقي الحساب")');
    // والقايمة اللي ما نزلتش ليها رسالتها المختلفة، مش نفس الرسالة
    expect(SRC).toContain('t("بيانات {list} لسه ما نزلتش على الموبايل"');
  });
});
