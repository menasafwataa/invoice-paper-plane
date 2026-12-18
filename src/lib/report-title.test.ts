import { describe, expect, it } from "vitest";
import { reportHtml } from "./share";

/** عنوان الورقة ما يتكررش فيه «تقرير» لما الشاشة تدّي عنوان بيبدأ بيها. */
describe("عنوان التقرير المطبوع", () => {
  it("«تقرير الأرباح — ديسمبر 2026» ما يبقاش «تقرير — تقرير الأرباح»", () => {
    const html = reportHtml("شركة", "تقرير الأرباح — ديسمبر 2026", [["ربح الأصناف", "520 EGP"]], "EGP");
    expect(html).not.toContain("تقرير — تقرير");
    expect(html).toContain("تقرير الأرباح — ديسمبر 2026");
  });

  it("عنوان عادي (فترة) بيفضل قبله «تقرير —»", () => {
    const html = reportHtml("شركة", "ديسمبر 2026", [["بيع", "100 EGP"]], "EGP");
    expect(html).toContain("تقرير — ديسمبر 2026");
  });
});
