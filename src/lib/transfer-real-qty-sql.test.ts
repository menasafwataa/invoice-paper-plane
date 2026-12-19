import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SQL = readFileSync(resolve(process.cwd(), "supabase/migrations/20261220150000_transfer_within_product_qty.sql"), "utf8");
const ORDER = readFileSync(resolve(process.cwd(), "migrations.order"), "utf8");

/**
 * القاعدة لازم تحرس نفس الرقم اللي الشاشة بتحسبه: التحويل ما يعدّيش الكمية الحقيقية للصنف.
 * الشاشة وحدها مش كفاية — الطابور بيبعت التحويل لوحده من غير ما يعدّي عليها.
 */
describe("transfer_stock: سقف الكمية الحقيقية", () => {
  it("بتقرا كمية الصنف الحقيقية وتخصم باقي المخازن", () => {
    expect(SQL).toContain("SELECT qty INTO v_truth FROM public.products WHERE id = p_product AND company_id = cid;");
    expect(SQL).toContain("WHERE product_id = p_product AND warehouse_id <> p_from;");
    expect(SQL).toContain("IF p_qty > greatest(coalesce(v_truth, 0) - v_others, 0) THEN");
  });

  it("الفحص قبل أي حركة مخزون", () => {
    expect(SQL.indexOf("transfer exceeds the real product quantity")).toBeLessThan(
      SQL.indexOf("PERFORM public._apply_stock(p_product, p_from, -p_qty);"),
    );
  });

  it("نفس التوقيع والصلاحيات، والملف في ترتيب التشغيل", () => {
    expect(SQL).toContain("public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)");
    expect(SQL).toContain("GRANT EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) TO authenticated;");
    expect(ORDER).toContain("20261220150000_transfer_within_product_qty.sql");
  });
});
