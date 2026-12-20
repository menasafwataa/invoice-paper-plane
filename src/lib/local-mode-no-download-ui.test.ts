import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **الوضع المحلي: مفيش كارت تنزيل ولا عدّاد رفع** (٢٠ ديسمبر ٢٠٢٦، مينا: كارت «ما نزلش: الخطوة ٢٢
 * من ٣٠» وشريط «شامل ٤ مستند لسه ما اترفعش» على شاشة برنامج محلي بالكامل).
 *
 * في الوضع المحلي مفيش تنزيل ومفيش رفع. عدّاد بيقول للمستخدم إن فيه حاجة ناقصة وهو مش ناقص حاجة
 * بيقنعه إن البرنامج بايظ.
 */
const HOME = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/index.tsx"), "utf8");
const LAYOUT = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");

describe("مفيش واجهة تنزيل/رفع في الوضع المحلي", () => {
  it("كارت التنزيل (٣٠ خطوة) مش بيترسم", () => {
    expect(LAYOUT).toContain("{!isLocalOnly() && <WarmProgress />}");
    expect(HOME).toContain("{!isLocalOnly() && <OfflineReadyCard />}");
  });

  it("عدّاد «لسه ما اترفعش» مش بيترسم", () => {
    expect(HOME).toContain("{pendingDocs > 0 && !isLocalOnly() ? (");
  });

  it("الشاشات التانية: بادج «بانتظار الإرسال» في الأصناف والأطراف لسه محتاج نفس القاعدة", () => {
    // مش بيتغيّر هنا — الحارس بيسجّل الحالة عشان ما تتنساش (شوف التقرير).
    const products = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/products.tsx"), "utf8");
    const parties = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");
    expect(products).toContain("بانتظار الإرسال");
    expect(parties).toContain("بانتظار الإرسال");
  });
});
