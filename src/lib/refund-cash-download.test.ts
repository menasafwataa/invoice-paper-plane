import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **`refund_cash` لازم يوصل في نسخة الجهاز** (١٩ ديسمبر ٢٠٢٦): `returnInvoicesQuery` بتقرا المرتجعات
 * من نسخة الجهاز، والكاش اللي اترد قبل كده على نفس الأصل بيتخصم من المتاح. العمود ما كانش في
 * `INVOICE_DOWNLOAD_COLS`، فالمعاينة كانت بتقراه **صفر**: فاتورة ٤٠٠ مدفوع ١٢٠، مرتجع كاش ١٠٠،
 * ثم مرتجع كاش ١٠٠ تاني — القاعدة بترجّع ٢٠ (١٢٠−١٠٠) والنسخة المحلية بتقول ١٠٠ (فرق ٨٠).
 */
const src = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");

describe("أعمدة تنزيل الفواتير", () => {
  it("فيها refund_kind وrefund_cash", () => {
    const line = src.split("\n").find((l) => l.includes("id,number,created_at,invoice_type")) ?? "";
    expect(line).toContain("refund_cash");
    expect(line).toContain("refund_kind");
  });
});
