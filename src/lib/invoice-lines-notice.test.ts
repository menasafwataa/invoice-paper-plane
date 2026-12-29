import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * **مفيش حالة وسطية على شاشة الفاتورة** (٢٩ ديسمبر ٢٠٢٦، مينا: «مش عاوز الرسالة دي» — سكرين شوت
 * «الفاتورة لسه بتتقرا من الجهاز…» وتحته «جرّب تقراها تاني»).
 *
 * الشاشة كانت بتعرض سطر «البنود لسه بتتقرا — الأرقام اللي فوق هي المحفوظة على الجهاز»، وبعده بانر
 * «بنود الفاتورة لسه مش متاحة…» بزرار «نزّلها». القاعدة دلوقتي: الفاتورة بتفتح براسها وبنودها اللي
 * على الجهاز، ولو البنود مش موجودة بتفتح براسها بس في هدوء، والترميم بيكمّل في الخلفية. الطباعة
 * والمشاركة لسه بيتقفلوا على فاتورة ناقصة البنود (`needLines`).
 */
const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
const CODE = stripComments(SCREEN);

describe("شاشة الفاتورة: مفيش حالة انتظار ولا زرار إعادة محاولة", () => {
  it("مفيش سطر «لسه بتتقرا» ولا بانر «لسه مش متاحة»", () => {
    expect(CODE).not.toContain("البنود لسه بتتقرا");
    expect(CODE).not.toContain("بنود الفاتورة مش على الجهاز — الأرقام اللي فوق هي المحفوظة بس.");
    expect(CODE).not.toContain("بنود الفاتورة لسه مش متاحة على الجهاز — الأرقام");
    expect(CODE).not.toContain("linesStillReading && (");
    expect(CODE).not.toContain("linesMissing && !linesStillReading && (");
  });

  it("ومفيش زرار إعادة قراءة على شاشة الفاتورة", () => {
    expect(CODE).not.toContain('t("جرّب تقراها تاني")');
    expect(CODE).not.toContain('t("نزّلها")');
  });

  it("والطباعة والمشاركة لسه بيتقفلوا على فاتورة ناقصة البنود", () => {
    expect(CODE).toContain("const linesMissing = items.length === 0 && Number(invoice.total) > 0;");
    expect(CODE).toContain("if (needLines()) return;");
  });
});
