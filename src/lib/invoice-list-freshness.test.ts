import { describe, expect, it } from "vitest";
import { unionByFreshness } from "./data";
import type { Invoice } from "./types";

/**
 * **الأحدث يكسب** (٢٧ ديسمبر ٢٠٢٦) — قياس على مخزن مينا الحقيقي:
 *
 * `invoices` / `invoices:owner` = ١٠٬٦٧٦ صف · الفاتورة 00009 = **٤٠٠** · savedAt ٠٢:١٤
 * `invoices_full:owner` = ١٠٬٦٧٢ صف · نفس الفاتورة = **٣٠٠** · savedAt ٠١:٢٥
 * `invoices_recent:owner` = ٩ صفوف · **٣٠٠** · savedAt ٠١:٢٥
 *
 * القراءة كانت بترتّب بالأولوية الاسم، فالقايمة تاخد من `invoices_full:owner` الأقدم وتقول ٣٠٠،
 * والتقارير تقول ٤٠٠. القاعدة: **وقت الكتابة هو الحكم**.
 */
const inv = (o: Record<string, unknown>) =>
  ({
    id: "x", company_id: "co", party_id: "c1", party_name: "عميل", discount: 0,
    paid_amount: 0, created_at: "2026-12-10T10:00:00Z", invoice_items: [], ...o,
  }) as unknown as Invoice;

const old300 = inv({ id: "i9", number: "L-CR-00009", invoice_type: "credit_sale", total: 300 });
const new400 = inv({ id: "i9", number: "L-CR-00009", invoice_type: "credit_sale", total: 400 });

describe("قايمة الفواتير: النسخة الأحدث هي اللي تظهر", () => {
  it("الحالة الحقيقية: الأقدم ٣٠٠ (٠١:٢٥) والأحدث ٤٠٠ (٠٢:١٤) ⇒ ٤٠٠", () => {
    const union = unionByFreshness([
      { rows: [old300], savedAt: Date.parse("2026-12-27T01:25:30Z") },
      { rows: [new400], savedAt: Date.parse("2026-12-27T02:14:27Z") },
    ]);
    expect(union).toHaveLength(1);
    expect(union[0]!.total).toBe(400);
  });

  it("الترتيب في القايمة مش هو الحكم — حتى لو الأقدم جاي الأول", () => {
    const union = unionByFreshness([
      { rows: [old300], savedAt: 1 },
      { rows: [new400], savedAt: 2 },
    ]);
    expect(union[0]!.total).toBe(400);
  });

  it("قايمة أحدث بصفوف إضافية: بتضيف الجديد وتحتفظ بالقديم", () => {
    const other = inv({ id: "i10", number: "L-CR-00010", invoice_type: "credit_sale", total: 500 });
    const union = unionByFreshness([
      { rows: [old300, other], savedAt: 1 },
      { rows: [new400], savedAt: 2 },
    ]);
    expect(union.map((r) => r.id).sort()).toEqual(["i10", "i9"]);
    expect(union.find((r) => r.id === "i9")!.total).toBe(400);
  });

  it("قوايم فاضية أو من غير وقت: مفيش انفجار، والصفوف اللي بلا معرّف بتفضل", () => {
    const noId = inv({ id: "", number: null, invoice_type: "credit_sale", total: 70 });
    const union = unionByFreshness([{ rows: [], savedAt: 5 }, { rows: [noId], savedAt: 0 }, { rows: undefined, savedAt: 9 }]);
    expect(union).toHaveLength(1);
    expect(union[0]!.total).toBe(70);
  });
});
