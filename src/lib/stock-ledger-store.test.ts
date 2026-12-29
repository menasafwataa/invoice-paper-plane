import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MOVEMENTS_ENTRY,
  adjustmentMovement,
  appendMovements,
  balanceFromMovements,
  countMovement,
  movementsForInvoice,
  openingMovement,
  readMovements,
  reversalFor,
} from "./stock-ledger-store";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **الحركة مربوطة بالمستند، وما تتكررش** (٢٩ ديسمبر ٢٠٢٦، ٤.٢٢).
 *
 * الدليل اللي القياس طلعه على نسخة مينا: `stock_movements` = ٧٠٤ صف، **صفر منهم من فاتورة**، و٣٥١
 * صف فاضي. فالسجل ما كانش بيسجل أي حركة بيع/شراء. الاختبار ده بيقيس الأربع قواعد اللي مينا قالها:
 * بيع − · شراء + · مرتجع بيع + · مرتجع شراء −، والمفتاح الواحد، والعكس بدل المسح.
 */

const UID = "u-ledger-store";

/**
 * نفس تثبيت اختبار الكتابة على القاعدة: نطاق واحد ومستخدم واحد، وإلا الكاش بيقرا مفتاح وبيعمل
 * كتابة في مفتاح تاني (`scopeKey` بترجع `none` من غير نطاق) والقراءة تطلع فاضية أو مختلطة.
 */
vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
}));

const line = (product_id: string, qty: number, unit_factor = 1): InvoiceItem =>
  ({ product_id, product_name: "صنف", qty, unit_factor, unit: "قطعة" }) as unknown as InvoiceItem;

const invoice = (over: Partial<Invoice> & { id: string; invoice_type: Invoice["invoice_type"] }): Invoice =>
  ({ created_at: "2026-12-29T08:00:00.000Z", invoice_items: [], ...over }) as unknown as Invoice;

beforeEach(async () => {
  localStorage.clear();
  /**
   * الكاش على IndexedDB مش على localStorage، فالصفوف بتفضل بين الاختبارات. القياس هنا **بالفرق**
   * (`قبل` ← `بعد`) مش بالعدد المطلق — نفس اللي بيتقاس على الجهاز.
   */
});

describe("حركات الفواتير", () => {
  it("بيع − · شراء + · مرتجع بيع + · مرتجع شراء −", () => {
    const cases: Array<[Invoice["invoice_type"], number]> = [
      ["cash_sale", -3],
      ["credit_sale", -3],
      ["purchase", 3],
      ["sale_return", 3],
      ["purchase_return", -3],
    ];
    for (const [type, expected] of cases) {
      const rows = movementsForInvoice(invoice({ id: `inv-${type}`, invoice_type: type, invoice_items: [line("p1", 3)] }));
      expect(rows, type).toHaveLength(1);
      expect(rows[0]!.base_delta, type).toBe(expected);
      expect(rows[0]!.ref_id).toBe(`inv-${type}`);
    }
  });

  it("معامل الوحدة بيدخل في الأثر: ٢ كرتونة × ١٥ = ٣٠، مش ٢", () => {
    const rows = movementsForInvoice(
      invoice({ id: "inv-carton", invoice_type: "purchase", invoice_items: [line("p1", 2, 15)] }),
    );
    expect(rows[0]!.base_delta).toBe(30);
    expect(rows[0]!.factor).toBe(15);
    expect(rows[0]!.qty).toBe(2);
  });

  it("سطرين لنفس الصنف بمعاملين مختلفين = حركة واحدة بالأثر الكامل", () => {
    const rows = movementsForInvoice(
      invoice({
        id: "inv-mixed",
        invoice_type: "purchase",
        invoice_items: [line("p1", 2, 15), line("p1", 3, 1)],
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.base_delta).toBe(33);
    // معاملين مختلفين: الحركة بتتكتب بالوحدة الأساسية.
    expect(rows[0]!.factor).toBe(1);
    expect(rows[0]!.unit).toBeNull();
  });

  it("نفس الفاتورة مرتين ما بتكتبش حركتين", async () => {
    const rows = movementsForInvoice(
      invoice({ id: "inv-1", invoice_type: "purchase", invoice_items: [line("p1", 5)] }),
    );
    const first = await appendMovements(UID, rows);
    const second = await appendMovements(UID, rows);
    expect(first).toMatchObject({ added: 1, skipped: 0, saved: true });
    expect(second).toMatchObject({ added: 0, skipped: 1 });
    const all = await readMovements(UID);
    expect(all).toHaveLength(1);
    expect(balanceFromMovements(all).get("p1")).toBe(5);
  });

  it("التعديل بيعكس القديم ويكتب الجديد — الرصيد يمشي على الجديد بس", async () => {
    await appendMovements(
      UID,
      movementsForInvoice(invoice({ id: "inv-e", invoice_type: "cash_sale", invoice_items: [line("p-edit", 4)] })),
    );
    // الحركة بتاعت الاختبار ده بالذات — السجل فيه صفوف اللي قبله (الكاش على IndexedDB).
    const original = (await readMovements(UID)).find((r) => r.ref_id === "inv-e")!;
    // التعديل: ٤ ← ٦
    const before = (await readMovements(UID)).length;
    const reversed = await appendMovements(UID, [reversalFor(original, "2026-12-29T09:00:00.000Z")]);
    const edited = await appendMovements(
      UID,
      movementsForInvoice(
        invoice({
          id: "inv-e",
          invoice_type: "cash_sale",
          created_at: "2026-12-29T09:00:00.000Z",
          invoice_items: [line("p-edit", 6)],
        }),
      ).map((r) => ({ ...r, id: `${r.id}:2` })),
    );
    expect(reversed.added).toBe(1);
    expect(edited.added).toBe(1);
    const all = await readMovements(UID);
    // الأصل لسه في السجل — مفيش مسح.
    expect(all.length).toBe(before + 2);
    expect(all.filter((r) => r.ref_id === "inv-e")).toHaveLength(3);
    expect(balanceFromMovements(all).get("p-edit")).toBe(-6);
  });

  it("الصفوف القديمة (بلا base_delta وبلا صنف) بتفضل مكانها وبتتحسب بـqty", async () => {
    const legacy = [
      { id: "q:count:0", product_id: "p-old", warehouse_id: "w1", qty: 12, kind: "count", created_at: "2026-12-21T15:48:33.652Z" },
      { id: "8f76e3b7", created_at: "2026-12-24T16:43:59.944Z" },
    ];
    await appendMovements(UID, legacy as never);
    await appendMovements(
      UID,
      movementsForInvoice(invoice({ id: "inv-n", invoice_type: "purchase", invoice_items: [line("p-new", 2)] })),
    );
    const all = await readMovements(UID);
    expect(all.find((r) => r.id === "q:count:0")?.qty).toBe(12);
    expect(all.find((r) => r.id === "8f76e3b7")).toBeTruthy();
    expect(balanceFromMovements(all).get("p-old")).toBe(12);
    expect(balanceFromMovements(all).get("p-new")).toBe(2);
  });

  it("الافتتاحي والتسوية والجرد بمفاتيح ثابتة — الترحيل مرتين ما بيضاعفش", async () => {
    const rows = [
      openingMovement({ productId: "p-open", opening: 124, at: "2026-12-29T00:00:00.000Z" }),
      adjustmentMovement({ productId: "p-open", delta: -1977, at: "2026-12-29T00:00:00.000Z" }),
      countMovement({ productId: "p-open", delta: -3, at: "2026-12-29T10:00:00.000Z", countId: "c-1" }),
    ];
    expect(rows.map((r) => r.ref_type)).toEqual(["opening", "adjustment", "count"]);
    const before = (await readMovements(UID)).length;
    await appendMovements(UID, rows);
    const again = await appendMovements(UID, rows);
    expect(again.added).toBe(0);
    const all = await readMovements(UID);
    expect(all.length).toBe(before + 3);
    expect(balanceFromMovements(all).get("p-open")).toBe(124 - 1977 - 3);
  });
});
