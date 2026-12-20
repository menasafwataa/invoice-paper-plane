import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **شاشة الإدخال تفتح أخف** (٢٠ ديسمبر ٢٠٢٦، مينا: ١٣٠٢ مللي لفتحة `/new-invoice`).
 *
 * اللي بيتقرا مع الفتحة من غير ما الشاشة تحتاجه: قايمة عروض الأسعار (محتاجة بس لما تتحوّل) وقايمة
 * العروض/الخصومات (محتاجة لما يبقى فيه بند). القايمتين كانوا بيتقروا مع كل فتحة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("حمل فتحة شاشة الإدخال", () => {
  it("عروض الأسعار بتتقرا لما يتحوّل عرض سعر بس", () => {
    expect(SRC).toContain('useQuery({ ...quotationsQuery(), enabled: !!quote })');
    expect(stripComments(SRC)).not.toContain("useQuery(quotationsQuery())");
  });

  it("العروض/الخصومات بتتقرا لما يبقى فيه بند", () => {
    expect(SRC).toContain("useQuery({ ...promotionsQuery(), enabled: items.length > 0 })");
    expect(stripComments(SRC)).not.toContain("useQuery(promotionsQuery())");
  });

  it("قايمة الفواتير من الكاش بس (مش اشتراك)", () => {
    expect(SRC).toContain("qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? []");
  });
});
