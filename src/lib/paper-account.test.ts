import { describe, expect, it } from "vitest";
import type { InvoiceBalance } from "./accounting";
import { paperAccountFor } from "./paper-account";
import { accountLines } from "./share";
import type { Invoice, Payment } from "./types";

const money = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const noSide = () => "";

const invoice = (over: Partial<Invoice> = {}) =>
  ({
    id: "inv-1",
    number: "CS-1",
    invoice_type: "credit_sale",
    party_id: "c1",
    party_name: "ابناء ابو المكارم المزروه",
    subtotal: 1000,
    discount: 0,
    total: 1000,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-14T10:37:00Z",
    ...over,
  }) as unknown as Invoice;

// رقم مستند مختلف: `invoice()` بياخد رقم CS-1، و«مستند واحد = حركة واحدة» (٢٠ ديسمبر ٢٠٢٦) بتجمّع
// أي صفين بنفس النوع والرقم — فلو الرقم القديم فضل CS-1 الفاتورتين بيتحسبوا واحدة. الرقم هنا جزء من
// الشكل الواقعي للاختبار مش تغيير في الـassertion: الحساب السابق لسه ٦٠٠ والحالي ١٦٠٠.
const olderInvoice = (total: number, paid: number) =>
  invoice({ id: "inv-old", number: "CS-0", total, paid_amount: paid, created_at: "2026-12-01T10:00:00Z" });

const voucher = (amount: number) =>
  ({ id: "p1", party_id: "c1", party_type: "customer", direction: "in", amount, created_at: "2026-12-10T10:00:00Z" }) as unknown as Payment;

describe("حساب الورق: عميل مكتوب على الفاتورة (لسه ما اتعملش)", () => {
  it("الحساب السابق = ٠ مش «غير متاح»", () => {
    const bal = paperAccountFor({
      invoice: invoice({ party_id: null, party_name: "ابناء ابو المكارم المزروه" }),
      partyType: "customer",
      openingBalance: 0,
      invoices: [],
      payments: [],
    });
    expect(bal).not.toBeNull();
    expect(bal!.previous).toBe(0);
    expect(bal!.remaining).toBe(1000);
    expect(bal!.current).toBe(1000);
  });

  it("بيع سريع بدون اسم مالوش حساب أصلًا", () => {
    expect(
      paperAccountFor({ invoice: invoice({ party_id: null, party_name: null }), partyType: "customer", openingBalance: 0, invoices: [], payments: [] }),
    ).toBeNull();
  });
});

describe("حساب الورق: عميل موجود والجهاز فيه حركاته", () => {
  it("بيتحسب من فواتيره ومدفوعاته حتى لو قايمة أرصدة العملاء مش على الجهاز", () => {
    const bal = paperAccountFor({
      invoice: invoice(),
      partyType: "customer",
      openingBalance: 0,
      invoices: [olderInvoice(800, 0), invoice()],
      payments: [voucher(200)],
    });
    expect(bal).not.toBeNull();
    // ٨٠٠ فاتورة قديمة − ٢٠٠ سداد = ٦٠٠ قبل الفاتورة دي، وبعدها ١٠٠٠ → ١٦٠٠
    expect(bal!.previous).toBe(600);
    expect(bal!.current).toBe(1600);
  });

  it("الرصيد الافتتاحي بيتحسب", () => {
    const bal = paperAccountFor({ invoice: invoice(), partyType: "customer", openingBalance: 250, invoices: [invoice()], payments: [] });
    expect(bal!.previous).toBe(250);
  });
});

describe("حساب الورق: عميل مجهول تمامًا", () => {
  it("مفيش عنه أي حاجة على الجهاز → غير متاح", () => {
    expect(
      paperAccountFor({ invoice: invoice(), partyType: "customer", openingBalance: null, invoices: [], payments: [] }),
    ).toBeNull();
    expect(
      paperAccountFor({ invoice: invoice(), partyType: "customer", openingBalance: 0, invoices: null, payments: [] }),
    ).toBeNull();
    expect(
      paperAccountFor({ invoice: invoice(), partyType: "customer", openingBalance: 0, invoices: [], payments: null }),
    ).toBeNull();
  });
});

describe("أسطر الورق", () => {
  it("عميل بالاسم من غير id: مفيش سطر «الحساب السابق» — الورق بيقول «الباقي»", () => {
    // قرار مينا ١٧ ديسمبر ٢٠٢٦: اسم مكتوب على فاتورة نقدية مش حساب. الورق ما يطبعش «غير متاح»
    // ولا صفر مكان رقم — بيطبع «الباقي» بس.
    const inv = invoice({ party_id: null, party_name: "عميل جديد" });
    const bal: InvoiceBalance = { previous: 0, effect: 1000, remaining: 1000, current: 1000 };
    const byLabel = new Map(accountLines(inv, bal, money, noSide).map((r) => [r.label, r.value]));
    expect(byLabel.get("الحساب السابق")).toBeUndefined();
    expect(byLabel.get("الحساب الحالي")).toBeUndefined();
    expect(byLabel.get("الباقي")).toBe("1,000");
  });
});
