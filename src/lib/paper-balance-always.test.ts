import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { remainingShownFor } from "./paid-shown";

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

  /**
   * **«الباقي من الفاتورة» من الرصيد الحيّ** (٣٠ ديسمبر ٢٠٢٦): الحساب انتقل لـ`remainingShownFor`
   * في `paid-shown.ts` (باتش بلوك الرصيد)، فالتست كان بيدوّر على نص مش موجود. القاعدة نفسها لسه
   * واقفة: الحيّ (الأثر) أولًا، بعده البلوك المخزّن، وأخيرًا الإجمالي − المدفوع. بنقيسها بالسلوك
   * مش بشكل الكود، وبنثبّت التوصيل من `share.ts`.
   */
  it("«الباقي من الفاتورة» بياخد الأثر الحيّ، والبلوك المخزّن شبكة أمان", () => {
    // الحيّ بيكسب على المخزّن (٧٨٠٫٠٢ مقابل ٥٠٠).
    expect(remainingShownFor({ isReturn: false, effect: 780.02, storedRemaining: 500, total: 1000, paid: 219.98 })).toBe(780.02);
    // مفيش حيّ: المخزّن.
    expect(remainingShownFor({ isReturn: false, effect: null, storedRemaining: 530, total: 2030, paid: 1500 })).toBe(530);
    // مفيش حيّ ولا مخزّن: الإجمالي − المدفوع.
    expect(remainingShownFor({ isReturn: false, effect: null, storedRemaining: null, total: 1000, paid: 300 })).toBe(700);
    // المرتجع مالهوش باقي.
    expect(remainingShownFor({ isReturn: true, effect: 500, storedRemaining: 500, total: 500, paid: 0 })).toBe(0);
  });

  it("share.ts بيغذّي البلوك بالرصيد الحيّ والبلوك المخزّن", () => {
    const at = share.split("\n").findIndex((l) => l.includes("remainingShownFor({"));
    expect(at).toBeGreaterThan(-1);
    const block = share.split("\n").slice(at, at + 7).join("\n");
    expect(block).toContain("effect: effectShown");
    expect(block).toContain("storedRemaining: stored ? stored.remaining : null");
  });
});
