/**
 * **سطر العدّادين فوق جدول الكشف** (٢٨ ديسمبر ٢٠٢٦، قرار البوابة): القايمة معروضة ٥٠ من ٣٥٨، والزر
 * تحت — فاللي فوق كان بيتقري كأنه الكشف كله. السطر بيقول الرقمين، والسندات من نفس مصدر الرصيد.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = readFileSync(join(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");

describe("سطر العدّادين", () => {
  it("بيقول المعروض والكل", () => {
    expect(SRC).toContain('{t("معروض")} {Math.min(shownRows, screenRows.length)}');
    expect(SRC).toContain("{screenRows.length} {t(\"حركة\")}");
  });

  it("السندات من نفس مصدر الرصيد", () => {
    expect(SRC).toContain('{t("السندات")} {payments.length}');
  });

  it("الصفحة لسه ٥٠ والزر مكانه", () => {
    expect(SRC).toContain("useState(50)");
    expect(SRC).toContain('t("عرض المزيد")');
  });
});
