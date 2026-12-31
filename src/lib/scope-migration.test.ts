import { beforeEach, describe, expect, it } from "vitest";
import { enqueueInvoice, readQueue } from "./offline-queue";
import { forgetScope } from "./scope";

// ٣١ ديسمبر ٢٠٢٦: الحفظ بيرفض فاتورة بإجمالي وبلا بنود (`assertInvoiceHasItems`، ٢٧ ديسمبر).
const inv = {
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "",
  subtotal: 10,
  discount: 0,
  total: 10,
  paid_amount: 10,
  notes: null,
  invoice_items: [{ product_id: "p-1", name: "x", qty: 1, price: 10, discount: 0, total: 10, unit_factor: 1 }],
} as never;

function chooseCompany(id: string) {
  forgetScope();
  localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: id, branch_id: null }));
}

describe("queue written before companies existed", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetScope();
  });

  const legacy = () => {
    // The shape the old version wrote, produced by the real function while no company is known.
    // ٣١ ديسمبر ٢٠٢٦: البنود هي الوسيط التالت، والحفظ بيرفض فاتورة بإجمالي وبلا بنود
    // (`assertInvoiceHasItems`، ٢٧ ديسمبر) — سطر واحد يطابق الإجمالي.
    const e = enqueueInvoice("u1", inv, [{ product_id: "p-1", name: "x", qty: 1, price: 10, discount: 0, total: 10, unit_factor: 1 }] as never, 1000);
    const raw = localStorage.getItem("oqueue-v2:u1:none") as string;
    localStorage.removeItem("oqueue-v2:u1:none");
    localStorage.setItem("oqueue-v1:u1", raw);
    return e;
  };

  it("is still there, and still sent, once the company is known", () => {
    const e = legacy();
    /**
     * ٢٥ ديسمبر ٢٠٢٦ (الوالد: «الطابور ما يضيعش لما الشركة تبقى مش معروفة»): الصفوف بتتلم تحت
     * `none` **فورًا** بدل ما تستنى لحد ما الشركة تتعرف — على vc305 سبعة صفوف كانت مش ظاهرة في أي
     * قايمة ولا رصيد. اللي بيتحرس هنا: نفس الصف، مرة واحدة، ومفتاح v1 بيتفضّى.
     */
    expect(readQueue("u1").map((q) => q.localId)).toEqual([e.localId]);
    chooseCompany("c1");
    expect(readQueue("u1").map((q) => q.localId)).toEqual([e.localId]);
    expect(localStorage.getItem("oqueue-v1:u1")).toBeNull();
  });

  it("goes to one company only, never a second one", () => {
    legacy();
    chooseCompany("c1");
    expect(readQueue("u1")).toHaveLength(1);
    chooseCompany("c2");
    expect(readQueue("u1")).toHaveLength(0);
    chooseCompany("c1");
    expect(readQueue("u1")).toHaveLength(1);
  });

  it("does not duplicate an entry that is already under the company key", () => {
    const e = legacy();
    chooseCompany("c1");
    enqueueInvoice("u1", inv, [{ product_id: "p-2", name: "y", qty: 1, price: 10, discount: 0, total: 10, unit_factor: 1 }] as never, 2000);
    localStorage.setItem("oqueue-v1:u1", JSON.stringify([{ ...e }]));
    const ids = readQueue("u1").map((q) => q.localId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(e.localId);
  });
});
