import { describe, expect, it } from "vitest";
import { pendingAsInvoices } from "./pending";
import type { QueuedInvoice } from "./offline-queue";

/**
 * فاتورة اتكتبت في الشارع من غير نت.
 *
 * شاشة الزيارة بتقرا الطابور وبتقول «{n} فاتورة لسه ما اتبعتتش — هتتحسب زيارة أول ما تتبعت».
 * السطر ده بيظهر من الفواتير المستنية، فلو pendingAsInvoices رجّعت فاضي (أو رجّعت الفاتورة
 * من غير اسمها ومبلغها) السطر بيختفي والمندوب يفتكر إن الفاتورة ضاعت.
 */
const queued = (over: Partial<QueuedInvoice> = {}) =>
  ({
    localId: "inv-local-1",
    createdAt: Date.UTC(2026, 11, 14, 6, 0),
    kind: "create",
    attempts: 0,
    invoice: {
      invoice_type: "credit_sale",
      party_id: "cust-a",
      party_name: "طاهر",
      subtotal: 300,
      discount: 0,
      total: 300,
      paid_amount: 0,
      notes: null,
      extra_charges: [],
    },
    items: [],
    ...over,
  }) as unknown as QueuedInvoice;

describe("فاتورة في الطابور", () => {
  it("بتظهر كفاتورة مستنية بنفس الاسم والمبلغ", () => {
    const [p] = pendingAsInvoices([queued()]);
    expect(p).toBeDefined();
    expect(p!.id).toBe("inv-local-1");
    expect(p!.party_name).toBe("طاهر");
    expect(p!.total).toBe(300);
    expect(p!.pending).toBe(true);
  });

  it("التعديل مش فاتورة جديدة: مش بيتحسب زيارة", () => {
    const rows = pendingAsInvoices([queued({ kind: "update", invoiceId: "inv-1" })]);
    expect(rows).toHaveLength(0);
  });

  it("الفاتورة اللي اتبعتت بتخرج من القايمة", () => {
    const rows = pendingAsInvoices([queued({ invoiceSent: true } as Partial<QueuedInvoice>)]);
    expect(rows).toHaveLength(0);
  });
});
