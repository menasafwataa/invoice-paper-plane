import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **بعد الحفظ الشريط ما يقولش «فيه تعديلات مش محفوظة»** (٣٠ ديسمبر ٢٠٢٦، عيب ٥٠).
 *
 * `dirty` = `formIsDirty(cleanSnapshot, snapshotRef)`، و`cleanSnapshot` كان بيتحدّث في التهيئة بس.
 * فبعد ما الفاتورة تتحفظ، المقارنة تفضل على الشكل اللي قبل الحفظ والشريط يفضل ظاهر — يعني الشاشة
 * بتقول للمستخدم إن شغله ما اتحفظش وهو اتحفظ.
 *
 * الحارس: نقطة الأساس بتتحدّث في **نفس بلوك نجاح الحفظ** (`lastSavedDoc.current = …`)، مش في التهيئة بس.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("تعديلات مش محفوظة بعد الحفظ", () => {
  it("نقطة الأساس بتتحدّث بعد نجاح الكتابة", () => {
    const saved = SRC.indexOf("lastSavedDoc.current = { invoice:");
    expect(saved).toBeGreaterThan(0);
    const after = SRC.slice(saved, saved + 1200);
    expect(after).toContain("cleanSnapshot.current = snapshotRef.current()");
  });

  it("ومازالت بتتحدّث في التهيئة كمان (المسودة المستعادة تفضل «مش محفوظة»)", () => {
    const all = [...SRC.matchAll(/cleanSnapshot\.current = snapshotRef\.current\(\)/g)];
    expect(all.length).toBeGreaterThanOrEqual(4);
  });
});
