import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { paperAccountFor, partyRowsKnown } from "./paper-account";
import type { Invoice, Payment } from "./types";

const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "i1",
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "ابناء ابو المكارم",
    subtotal: 100,
    discount: 0,
    total: 100,
    paid_amount: 0,
    created_at: "2026-12-01T09:00:00Z",
    invoice_items: [],
    ...over,
  }) as unknown as Invoice;

describe("هل نعرف صفوف العميل", () => {
  it("لو نسخته هو موجودة، نعرف", () => {
    expect(partyRowsKnown(3, false, 0)).toBe(true);
  });

  it("لو نسخته فاضية والقايمة الكبيرة على الجهاز، نعرف برضه", () => {
    expect(partyRowsKnown(0, true, 12)).toBe(true);
  });

  it("لو مفيش أي حاجة على الجهاز، ما نعرفش", () => {
    expect(partyRowsKnown(0, true, 0)).toBe(false);
    expect(partyRowsKnown(undefined, true, 0)).toBe(false);
  });
});

describe("الحساب السابق بيتحسب من اللي على الجهاز", () => {
  it("فاتورة قديمة + دفعة على الجهاز → رقم، مش «غير متاح»", () => {
    const earlier = inv({ id: "i0", total: 300, paid_amount: 100, created_at: "2026-11-01T09:00:00Z" });
    const payment = { id: "pay1", party_id: "p1", party_type: "customer", amount: 50, created_at: "2026-11-02T09:00:00Z" } as unknown as Payment;
    const bal = paperAccountFor({
      invoice: inv({ id: "i1", total: 100 }),
      partyType: "customer",
      openingBalance: 0,
      invoices: [earlier, inv({ id: "i1", total: 100 })],
      payments: [payment],
    });
    expect(bal).not.toBeNull();
    // 200 unpaid on the earlier invoice, 50 paid on account.
    expect(bal!.previous).toBe(150);
  });

  it("ما بيرجعش رقم لو مفيش أي صف عن العميل", () => {
    expect(
      paperAccountFor({ invoice: inv({}), partyType: "customer", openingBalance: null, invoices: null, payments: null }),
    ).toBeNull();
  });
});

describe("شاشة الفاتورة بتقرا القايمة الكبيرة من الكاش", () => {
  it("بتضيف فواتير العميل من قايمة الشركة اللي التنزيل بيملاها", () => {
    expect(SCREEN).toContain("const { data: companyInvoices } = useQuery({ ...invoicesQuery(), enabled: false });");
    expect(SCREEN).toContain("const devicePartyInvoices = invoice?.party_id");
    expect(SCREEN).toContain("...devicePartyInvoices,");
  });

  it("ما بقتش تشترط نسخة العميل الخاصة عشان تحسب", () => {
    expect(SCREEN).toContain("const invoicesKnown = partyRowsKnown(");
    expect(SCREEN).toContain("(!invoice.party_id || invoicesKnown)");
    expect(SCREEN).not.toContain("    !partyInvoicesMissing &&\n    (!invoice.party_id || partyInvoicesRead.data !== undefined)");
  });
});
