import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **الورق ما يطبعش «الباقي» من غير الرصيد** (٢٩ ديسمبر ٢٠٢٦).
 *
 * `accountLines` بقت بتاخد «الباقي من الفاتورة» من `bal.remaining` (فيه توزيع السندات غير المربوطة).
 * المسار الاحتياطي (`remainingOf` الخام) بيتنفّذ بس لو `bal` مش مبعوت — وساعتها الورق يقول رقم
 * مختلف عن الشاشة. الحارس ده بيثبت إن التلات مواضع اللي بتطبع الورق كلهم بيبعتوا `bal`.
 */
const share = readFileSync(join(__dirname, "share.ts"), "utf8");

describe("الورق والحساب", () => {
  it("كل نداء لـaccountLines بيبعت bal", () => {
    // النداءات بس (التعريف مكتوب على أكتر من سطر وبادئته `export function`).
    const calls = share.match(/accountLines\(invoice, [^)]*/g) ?? [];
    expect(calls.length).toBe(3);
    for (const call of calls) expect(call).toContain("accountLines(invoice, bal,");
  });

  it("«الباقي من الفاتورة» بيقرا bal.remaining", () => {
    expect(share).toMatch(/bal\s*\n?\s*\?\s*round2\(bal\.remaining\)/);
  });
});
