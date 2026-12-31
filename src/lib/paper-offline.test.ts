import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { paperAccountFor, partyRowsKnown } from "./paper-account";
import type { Invoice, Payment } from "./types";
import { stripComments } from "@/test/strip-comments";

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
    /**
     * ٣١ ديسمبر ٢٠٢٦: القايمة بقت بتتقرا من `deviceAllInvoices` (نفس مصدر أرصدة الطرف) بدل
     * `companyInvoices`، والصفوف بتتدمج بـ`mergeById`. النية زي ما هي: فواتير العميل بتيجي من
     * قايمة الشركة اللي التنزيل بيملاها، مش من نسخة العميل الخاصة.
     */
    expect(SCREEN).toContain("const devicePartyInvoices = partyIdForIndex");
    expect(SCREEN).toContain("(deviceAllInvoices.data ?? []).filter(");
    expect(SCREEN).toContain("devicePartyInvoices,");
  });

  it("ما بقتش تشترط نسخة العميل الخاصة عشان تحسب", () => {
    expect(SCREEN).toContain("const invoicesKnown = partyRowsKnown(");
    // ٣١ ديسمبر ٢٠٢٦: الشرط بقى بيستنى كمان تحميل الفهرس (`!indexLoading`).
    expect(SCREEN).toContain("const balanceReady = !balanceGap && !indexLoading;");
    expect(stripComments(SCREEN)).not.toContain("    !partyInvoicesMissing &&\n    (!invoice.party_id || partyInvoicesRead.data !== undefined)");
  });
});

describe("سبب «الرصيد مش ظاهر»", () => {
  it("فاتورة بيع محتاجة قايمة العملاء بس — مش قايمة الموردين", async () => {
    const { balanceGapFor } = await import("./paper-account");
    // Customers on the device, suppliers missing: a sale still has everything it needs.
    expect(balanceGapFor({ partyId: "p1", sideListReady: true, paymentsReady: true, invoicesKnown: true })).toBeNull();
  });

  it("لو القايمة اللي الفاتورة محتاجاها مش على الجهاز، السبب بيقولها بالاسم", async () => {
    const { balanceGapFor } = await import("./paper-account");
    expect(balanceGapFor({ partyId: "p1", sideListReady: false, paymentsReady: true, invoicesKnown: true })).toBe("parties");
    expect(balanceGapFor({ partyId: "p1", sideListReady: true, paymentsReady: false, invoicesKnown: true })).toBe("payments");
    expect(balanceGapFor({ partyId: "p1", sideListReady: true, paymentsReady: true, invoicesKnown: false })).toBe("invoices");
  });

  it("فاتورة بدون عميل مالهاش حساب أصلًا", async () => {
    const { balanceGapFor } = await import("./paper-account");
    expect(balanceGapFor({ partyId: null, sideListReady: false, paymentsReady: false, invoicesKnown: false })).toBeNull();
  });

  it("الشاشة بقت تقول السبب وتدّي زرار تنزيل، مش جملة واحدة مبهمة", () => {
    expect(SCREEN).toContain("const sideList = purchaseSide ? \"suppliers\" : \"customers\";");
    expect(SCREEN).toContain("const balanceGap = balanceGapFor({");
    // ٣١ ديسمبر ٢٠٢٦: الشرط بقى بيستنى كمان تحميل الفهرس (`!indexLoading`).
    expect(SCREEN).toContain("const balanceReady = !balanceGap && !indexLoading;");
    expect(SCREEN).toContain("الرصيد مش ظاهر لأن قايمة {list} لسه مش على الموبايل.");
    expect(SCREEN).toContain("{balanceGap && <DownloadNowButton />}");
    // The old rule asked for both lists on every invoice.
    expect(stripComments(SCREEN)).not.toContain("customersRead.data !== undefined &&\n    suppliersRead.data !== undefined &&");
  });
});
