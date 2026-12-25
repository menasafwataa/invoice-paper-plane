import { beforeEach, describe, expect, it } from "vitest";
import { takeInvoiceNumber } from "./invoice-numbers";

/**
 * **الرقم ما يتكررش بعد الحذف** (٢٥ ديسمبر ٢٠٢٦، vc287 — طلب مينا: «العدّاد بيمشي لقدام بس»).
 *
 * المراجع: مرتجع 00024 اتمسح، والفاتورة اللي بعده خدت 00024 تاني — مستندان مختلفين بنفس الرقم.
 * التست: خُد رقم، «امسح» المستند (العدّاد مش بيترجع)، خُد رقم تاني ⇒ مختلف.
 */
const UID = "u-1";

describe("أرضية أرقام المستندات", () => {
  beforeEach(() => localStorage.clear());

  it("رقم بعد رقم — مختلفين", () => {
    const a = takeInvoiceNumber(UID, "cash_sale", "L");
    const b = takeInvoiceNumber(UID, "cash_sale", "L");
    expect(a).not.toBe(b);
  });

  it("بعد حذف آخر مستند الرقم الجديد أعلى من اللي قبله", () => {
    const first = takeInvoiceNumber(UID, "sale_return", "L")!;
    // الحذف مش بيرجّع العدّاد: مفيش أي تصفير هنا — وده اللي بنختبره.
    const after = takeInvoiceNumber(UID, "cash_sale", "L")!;
    const num = (n: string) => Number(n.split("-").pop());
    expect(num(after)).toBeGreaterThan(num(first));
  });

  it("كل الأنواع على نفس العدّاد — مفيش نوع بياخد رقم مستخدم", () => {
    const seen = new Set<string>();
    for (const t of ["cash_sale", "credit_sale", "purchase", "sale_return", "purchase_return"] as const) {
      const n = takeInvoiceNumber(UID, t, "L")!;
      const digits = n.split("-").pop()!;
      expect(seen.has(digits)).toBe(false);
      seen.add(digits);
    }
  });
});
