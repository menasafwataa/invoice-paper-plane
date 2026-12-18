import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * عيب بيانات حقيقي: الاستعادة كانت بتضيف «المخزن الرئيسي» تاني لأن الشركة الجديدة بتاخده من
 * الترigger. مخزنين بنفس الاسم = المخزون بيتقسم بينهم. الحارس ده بيثبت إن المخازن بتتطابق بالاسم.
 */
describe("استعادة المخازن", () => {
  const sql = readFileSync("supabase/migrations/20261218041000_restore_stock_movements_notifications.sql", "utf8");

  it("warehouses مش في لستة الإدخال المباشر", () => {
    const flat = sql.slice(sql.indexOf("foreach t in array array["), sql.indexOf("] loop"));
    expect(flat).not.toMatch(/'warehouses'/);
  });

  it("فيها خطوة مطابقة بالاسم قبل التحويلات", () => {
    const block = sql.slice(sql.indexOf("2.5) المخازن"), sql.indexOf("-- 3) التحويلات"));
    expect(block).toMatch(/btrim\(d\.name\) = btrim\(s2\.name\)/);
    expect(block).toMatch(/company_id = cid/);
    // الـid من الملف ما بيتاخدش: مخزن الشركة القديمة مالوش علاقة بالجديدة
    expect(block).toMatch(/- 'id'/);
  });
});
