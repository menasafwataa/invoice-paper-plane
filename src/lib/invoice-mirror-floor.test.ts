/**
 * **أرضية صلبة على قوايم الفواتير** (٢٨ ديسمبر ٢٠٢٦): `invoices` ١٠,٨٣٠ ⇒ ٥٠٠ بعد فتح كشف حساب،
 * وبعد إعادة التشغيل كل المفاتيح ٥٠٠. القاعدة: أي كتابة بعدد صفوف أقل من اللي على الجهاز تترفض،
 * إلا لو المسار قال صريح `allowShrink` (الحذف الصريح بس).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = readFileSync(join(process.cwd(), "src/lib/offline-cache.ts"), "utf8");

describe("أرضية قوايم الفواتير", () => {
  it("الأسماء المحمية: خمسة، والعدد مثبت في التست", () => {
    const at = SRC.indexOf("const NEVER_SHRINK = [");
    const line = SRC.slice(at, SRC.indexOf("]", at));
    for (const n of ["invoice_items", "invoices", "invoices_recent", "invoices_full", "stock_movements"]) {
      expect(line).toContain(`"${n}"`);
    }
    // العدد نفسه: أي اسم جديد يتضاف لازم يتكتب هنا كمان — الحارس ده اللي بيمنع كاتب مستقبلي.
    expect((line.match(/"/g) ?? []).length / 2).toBe(5);
  });

  it("الرفض بيحصل قبل الكتابة ومش بيعتمد على عدّاد", () => {
    const at = SRC.indexOf("async function namesAllowedToShrink(");
    const body = SRC.slice(at, SRC.indexOf("async function writeEntries(", at));
    expect(body).toContain("if (next.length < onDevice) {");
    expect(body).toContain("refused");
    // مفيش أي مقارنة بعدّاد أو `total` في قرار الرفض
    expect(body).not.toContain("total");
  });

  it("الحذف الصريح لسه بيعدّي بـallowShrink", () => {
    const at = SRC.indexOf("await writeEntries(userId, snap, touched, [`invoice:${invoiceId}`]");
    expect(at).toBeGreaterThan(-1);
    expect(SRC.slice(at, at + 140)).toContain("allowShrink: true");
  });

  it("كل كتابة على قوايم الفواتير بتتطبع بالعدد والستاك", () => {
    expect(SRC).toContain("[mirror-write]");
    expect(SRC).toContain("new Error().stack");
  });
});
