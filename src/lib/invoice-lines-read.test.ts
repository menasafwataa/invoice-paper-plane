import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoiceLinesOnDevice } from "./invoice-lines-read";
import { writeOfflineEntryVerified } from "./offline-cache";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **الفاتورة اللي مستندها رأس بس بترجع ببنودها** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد (ب)).
 *
 * الحالة الحقيقية: `L-CR-66729` — ترميم ٩٧٦ كتب لها مستند `invoice_items: []`، والتعمير كتب بنودها
 * السبعة في قايمة `invoice_items`. الشاشة كانت بتحبس على المستند الفاضي وتقول «مالهاش بنود».
 * القياس هنا: القارئ يرجّع **٧ بنود مجموعها ٦٬٨٨٧**.
 */

const UID = "u-lines-read";

vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
}));

const INVOICE = "1efdec3a-a091-48da-ac6a-ff7ffb5c6d6b";

const line = (i: number, total: number): InvoiceItem =>
  ({ id: `line-${INVOICE}-${i}`, invoice_id: INVOICE, product_name: "بند", qty: 1, price: total, total, unit_factor: 1 }) as unknown as InvoiceItem;

beforeEach(() => {
  localStorage.clear();
});

describe("بنود الفاتورة كما بتشوفها الشاشة", () => {
  it("مستند برأس وبلا بنود + قايمة فيها البنود ⇒ ٧ بنود مجموعها ٦٬٨٨٧", async () => {
    const totals = [550, 480, 4320, 350, 210, 212, 765];
    await writeOfflineEntryVerified(UID, `invoice:${INVOICE}`, {
      data: { id: INVOICE, invoice_type: "cash_sale", total: 6887, paid_amount: 6887, invoice_items: [] } as unknown as Invoice,
      savedAt: Date.now(),
    });
    await writeOfflineEntryVerified(UID, "invoice_items", {
      data: totals.map((t, i) => line(i + 1, t)),
      savedAt: Date.now(),
    });

    const rows = await invoiceLinesOnDevice(UID, INVOICE);
    expect(rows).toHaveLength(7);
    expect(Math.round(rows.reduce((s, r) => s + Number(r.total), 0) * 100) / 100).toBe(6887);
  });

  it("بنود السيرفر بتكسب على أي مصدر تاني", async () => {
    await writeOfflineEntryVerified(UID, "invoice_items", { data: [line(1, 999)], savedAt: Date.now() });
    const server = [line(1, 10), line(2, 20)];
    expect(await invoiceLinesOnDevice(UID, INVOICE, server)).toHaveLength(2);
  });

  it("مفيش بنود في أي مكان ⇒ قايمة فاضية (مش خطأ)", async () => {
    expect(await invoiceLinesOnDevice(UID, "inv-unknown")).toEqual([]);
  });
});
