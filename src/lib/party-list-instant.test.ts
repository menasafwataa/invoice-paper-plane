import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { partiesQuery } from "./data";

/**
 * قايمة العملاء في شاشة الفاتورة: المفروض تفتح فورًا من اللي على الجهاز، والسيرفر يحدّثها في الخلفية.
 * التستين دول على مستوى الكود (مش الشاشة): واحد بيقيس إن الليستة ليها عمر، والتاني بيتأكد إن الشاشة
 * مش بتستنى القايمة قبل ما ترسم.
 */
describe("قايمة العملاء جاهزة قبل ما السيرفر يرد", () => {
  it("الليستة ليها staleTime، فالكاش بيتقدّم من غير إعادة تحميل في كل فاتورة", () => {
    // كانت خمس دقايق، وبقت ٣٠ ثانية بقرار مني (15 ديسمبر 2026): العميل الجديد اللي بيتعمل جوه
    // `save_invoice` كان بيغيب عن «العملاء» لحد ما المدة تخلص. أونلاين السيرفر الأول، والنسخة
    // المحفوظة للقراءة الأوفلاين — لكن العمر لسه موجود، مش صفر.
    expect(partiesQuery("customers").staleTime).toBeGreaterThanOrEqual(30_000);
    expect(partiesQuery("suppliers").staleTime).toBeGreaterThanOrEqual(30_000);
  });

  it("شاشة الفاتورة بتعمل prefetch للقايمة مش بتستناها", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
    expect(src).not.toMatch(/ensureQueryData\(\s*partiesQuery/);
    expect(src).toMatch(/prefetchQuery\(partiesQuery\("customers"\)\)/);
    expect(src).toMatch(/prefetchQuery\(partiesQuery\("suppliers"\)\)/);
  });
});
