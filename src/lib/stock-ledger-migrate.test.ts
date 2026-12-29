import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runStockLedgerMigration } from "./stock-ledger-migrate";
import { appendMovements, balanceFromMovements, movementsForInvoice, readMovements } from "./stock-ledger-store";
import type { Invoice, InvoiceItem, Product } from "./types";

/**
 * **الترحيل ما بيغيّرش رقم، وما بيضاعفش** (٢٩ ديسمبر ٢٠٢٦).
 *
 * القاعدة اللي مينا قررها: الافتتاحي = المخزّن الحالي، والتسوية = سالب مجموع الحركات، فالمجموع بعد
 * الترحيل يساوي المخزّن لكل صنف — والصافي على نسخته كان +٤٠٬٨٥١ قصاد ٤٤٤ على الرف، يعني مستحيل
 * يتساوى من غير تسوية.
 */

const UID = "u-ledger-migrate";

vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
}));

const product = (id: string, qty: number): Product => ({ id, name: id, qty, unit: "قطعة" }) as unknown as Product;

const line = (product_id: string, qty: number): InvoiceItem =>
  ({ product_id, product_name: "بند", qty, unit_factor: 1, unit: "قطعة" }) as unknown as InvoiceItem;

const invoice = (id: string, type: Invoice["invoice_type"], productId: string, qty: number): Invoice =>
  ({
    id,
    invoice_type: type,
    created_at: "2026-12-20T10:00:00.000Z",
    invoice_items: [line(productId, qty)],
  }) as unknown as Invoice;

async function saveProducts(rows: Product[]) {
  const { writeOfflineEntryVerified } = await import("./offline-cache");
  await writeOfflineEntryVerified(UID, "products", { data: rows, savedAt: Date.now() });
}

beforeEach(() => {
  localStorage.clear();
});

describe("ترحيل سجل الحركات", () => {
  it("الافتتاحي = المخزّن، والتسوية = سالب الحركة، والمجموع بعد الترحيل = المخزّن", async () => {
    await saveProducts([product("p1", 45), product("p2", 7)]);
    // p1: شراء ٥٣٦٨ (مش مسجّل عليه بيع) — نفس شكل كفتة بداية على نسخته.
    await appendMovements(UID, movementsForInvoice(invoice("inv-1", "purchase", "p1", 5368)));

    const report = await runStockLedgerMigration(UID, "2026-12-29T00:00:00.000Z");

    expect(report.products).toBe(2);
    expect(report.openingWritten).toBe(2);
    // p1 بس ليه حركة، فـp2 مش محتاج تسوية.
    expect(report.adjustmentsWritten).toBe(1);
    expect(report.mismatched).toEqual([]);
    expect(report.negative).toEqual([]);
    const rows = await readMovements(UID);
    const balances = balanceFromMovements(rows);
    expect(balances.get("p1")).toBe(45);
    expect(balances.get("p2")).toBe(7);
    const adjustment = rows.find((r) => r.ref_type === "adjustment" && r.product_id === "p1");
    expect(adjustment?.base_delta).toBe(-5368);
    expect(adjustment?.id).toBe("adjustment:pre-ledger-1:p1");
  });

  it("الترحيل التاني ما بيضاعفش ولا بيغيّر حاجة", async () => {
    await saveProducts([product("p1", 45)]);
    await appendMovements(UID, movementsForInvoice(invoice("inv-1", "purchase", "p1", 100)));
    await runStockLedgerMigration(UID, "2026-12-29T00:00:00.000Z");
    const first = await readMovements(UID);
    const second = await runStockLedgerMigration(UID, "2026-12-29T01:00:00.000Z");
    expect(second.openingWritten).toBe(0);
    expect(second.adjustmentsWritten).toBe(0);
    expect((await readMovements(UID)).length).toBe(first.length);
    expect(balanceFromMovements(await readMovements(UID)).get("p1")).toBe(45);
  });

});
