/**
 * **عدّادات النسخة تقيس المخزن، مش اللي اتكتب** (٢٨ ديسمبر ٢٠٢٦): الملف طلع `complete: true` وفيه
 * ٤٥٠ سطر والمخزن ٥٥٠، و`payments_expected: 0` على جهاز نضيف ⇒ `payments_complete: true` بلا فحص.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = readFileSync(join(process.cwd(), "src/lib/backup.ts"), "utf8");

describe("عدّادات النسخة", () => {
  it("البنود: المتوقع من المخزن", () => {
    expect(SRC).toContain('readOfflineEntry<unknown[]>("invoice_items")');
    expect(SRC).toContain("items_in_store: linesStored");
    expect(SRC).toContain("linesRows >= (itemsExpected > 0 ? itemsExpected : linesStored)");
  });

  it("السندات: عدّاد حقيقي لما العلامة مش موجودة", () => {
    expect(SRC).toContain('readOfflineEntry<unknown[]>("payments")');
    expect(SRC).toContain('paymentsExpectedSource = "device"');
    expect(SRC).toContain("payments_expected_source: paymentsExpectedSource");
  });

  it("complete بتحسب الاتنين", () => {
    const fnAt = SRC.indexOf("export async function deviceBackupFile(");
    const at = SRC.indexOf("const complete =", fnAt);
    const body = SRC.slice(at, at + 300);
    expect(body).toContain("linesStored");
    expect(body).toContain("paymentsWhole");
  });
});
