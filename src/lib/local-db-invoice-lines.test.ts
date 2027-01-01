import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildLocalDb, handleDbRequest } from "./local-db";
import type { Invoice } from "./types";

/**
 * **الفاتورة وبنودها بيوصلوا القاعدة مع بعض** (٢٩ ديسمبر ٢٠٢٦).
 *
 * العيب المقيس على بيانات مينا: **٧٧ من ٨٩ فاتورة محلية بلا بنود**. السبب في الكود:
 * `case "upsertInvoice"` كان بينادي `insertInvoiceRow` وبس — الرأس بيتكتب والبنود ما بتتكتبش،
 * فكل قارئ للقاعدة (`linesForInvoices` · `deviceInvoice` · المخزون) بيلاقي فاتورة فاضية.
 */
const at = "2026-12-27T13:48:00.000Z";

const invoice = {
  id: "i1",
  number: "L-CS-66719",
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "عميل",
  subtotal: 3618,
  discount: 0,
  extra_total: 0,
  total: 3618,
  paid_amount: 3618,
  created_at: at,
} as unknown as Invoice;

const line = (id: string, product: string, qty: number) => ({
  id,
  invoice_id: "i1",
  product_id: product,
  qty,
  price: 100,
  total: qty * 100,
  unit_factor: 1,
  unit: "قطعة",
});

describe("upsertInvoice: الرأس والبنود مع بعض", () => {
  it("البنود بتتكتب مع الرأس وتتقرا", async () => {
    const db = await buildLocalDb({ invoices: [], invoice_items: [], customers: [], suppliers: [], payments: [], products: [] } as never);
    handleDbRequest(db, { kind: "upsertInvoice", row: invoice, partyKey: null, lines: [line("l1", "p1", 3), line("l2", "p2", 2)] });
    const rows = handleDbRequest(db, { kind: "linesForInvoices", ids: ["i1"] }) as { ok: true; value: Array<Record<string, unknown>> };
    expect(rows.ok).toBe(true);
    expect(rows.value.length).toBe(2);
    expect(rows.value.map((r) => r["product_id"]).sort()).toEqual(["p1", "p2"]);
  });

  it("كتابة رأس بلا بنود ما بتمسحش البنود اللي موجودة", async () => {
    const db = await buildLocalDb({ invoices: [], invoice_items: [], customers: [], suppliers: [], payments: [], products: [] } as never);
    handleDbRequest(db, { kind: "upsertInvoice", row: invoice, partyKey: null, lines: [line("l1", "p1", 3)] });
    handleDbRequest(db, { kind: "upsertInvoice", row: { ...invoice, total: 3700 } as never, partyKey: null });
    const rows = handleDbRequest(db, { kind: "linesForInvoices", ids: ["i1"] }) as { ok: true; value: unknown[] };
    expect(rows.value.length).toBe(1);
  });

  it("تعديل البنود بيستبدل القديم، مش بيضيف فوقه", async () => {
    const db = await buildLocalDb({ invoices: [], invoice_items: [], customers: [], suppliers: [], payments: [], products: [] } as never);
    handleDbRequest(db, { kind: "upsertInvoice", row: invoice, partyKey: null, lines: [line("l1", "p1", 3), line("l2", "p2", 2)] });
    handleDbRequest(db, { kind: "upsertInvoice", row: invoice, partyKey: null, lines: [line("l1", "p1", 5)] });
    const rows = handleDbRequest(db, { kind: "linesForInvoices", ids: ["i1"] }) as { ok: true; value: Array<Record<string, unknown>> };
    expect(rows.value.length).toBe(1);
    expect(Number(rows.value[0]?.["qty"])).toBe(5);
  });
});
