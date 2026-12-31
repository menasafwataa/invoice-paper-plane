import { describe, expect, it } from "vitest";
import { applyPendingStock } from "./pending";
import type { InvoiceItem, Product } from "./types";

/**
 * **الطابور بيحرّك المخزون قبل ما يتبعت** (٣١ ديسمبر ٢٠٢٦).
 *
 * العيب اللي الحارس ده بيمنعه: `applyPendingStock` كانت بتشترط `inv.invoice` على صفوف الطابور،
 * والشاشة بتمرّرلها الشكل **المسطّح** من `pendingAsInvoices` (مفيش `.invoice`) — فكل صف كان بيتشال،
 * وفاتورة اتحفظت أوفلاين ما بتحرّكش المخزون لحد ما تتبعت. ده كان بيسيب «فاتورة المشتريات مش بتزوّد
 * المخزون» على مسار الأوفلاين.
 *
 * الشكلين مقبولين دلوقتي، وصف مالوش مستند بيتشال، والمستند المعلّم «اتطبّق» ما بيتعدّش تاني.
 */
const product = (id: string, qty: number): Product => ({ id, name: `صنف ${id}`, qty } as unknown as Product);
const item = (product_id: string, qty: number): InvoiceItem =>
  ({ product_id, qty, unit_factor: 1, price: 10, total: qty * 10, discount: 0 }) as unknown as InvoiceItem;

/** صف طابور بالشكل المسطّح اللي `pendingAsInvoices` بترجّعه فعلًا. */
const flat = (kind: "purchase" | "cash_sale", qty: number, applied = false) => ({
  id: "L-1",
  localId: "L-1",
  invoice_type: kind,
  party_type: kind === "purchase" ? "supplier" : "customer",
  party_id: "x1",
  party_name: "طرف",
  stock_applied: applied,
  created_at: "2026-12-30T10:00:00.000Z",
  invoice_items: [item("p1", qty)],
});

const qtyOf = (rows: Product[], id = "p1") => Number(rows.find((p) => p.id === id)?.qty) || 0;

describe("حركة المخزون من الطابور", () => {
  it("فاتورة شراء في الطابور بتزوّد المخزون فورًا (شكل مسطّح)", () => {
    const out = applyPendingStock([product("p1", 0)], [flat("purchase", 5)] as never);
    expect(qtyOf(out)).toBe(5);
  });

  it("فاتورة بيع في الطابور بتنقص المخزون فورًا (شكل مسطّح)", () => {
    const out = applyPendingStock([product("p1", 10)], [flat("cash_sale", 4)] as never);
    expect(qtyOf(out)).toBe(6);
  });

  it("الصف اللي مالوش مستند خالص بيتشال ومابيكسرش حاجة", () => {
    const noDoc = { localId: "L-2", items: [item("p1", 7)] } as never;
    const out = applyPendingStock([product("p1", 10)], [noDoc] as never);
    expect(qtyOf(out)).toBe(10);
  });

  it("المستند المعلّم «اتطبّق على الرصيد» ما بيتعدّش تاني", () => {
    const out = applyPendingStock([product("p1", 5)], [flat("purchase", 5, true)] as never);
    expect(qtyOf(out)).toBe(5);
  });

  it("الشكل القديم `{ invoice, items }` لسه مقبول", () => {
    const row = { localId: "L-3", invoice: flat("purchase", 3), items: [item("p1", 3)] } as never;
    const out = applyPendingStock([product("p1", 0)], [row] as never);
    expect(qtyOf(out)).toBe(3);
  });
});

/**
 * **التحوّل الكامل: في الطابور ← اتبعتت ← الطابور فضي** (٣١ ديسمبر ٢٠٢٦).
 *
 * ده الحارس اللي كان هيمسك العيب من الناحية التانية: فاتورة شراء واحدة لازم تبان **٥ في التلات
 * لحظات** — قبل الإرسال (الطابور بيحرّك)، بعد الإرسال والمستند معلّم «اتطبّق» (الرصيد المخزّن شايلها)،
 * وبعد ما صف الطابور يتمسح. لو أي لحظة قالت ١٠ يبقى الحركة اتحسبت مرتين، ولو قالت ٠ يبقى ضاعت.
 */
describe("فاتورة شراء واحدة من الطابور للرصيد المخزّن", () => {
  const atQueue = () => applyPendingStock([product("p1", 0)], [flat("purchase", 5)] as never);

  it("١) وهي في الطابور: ٥", () => {
    expect(qtyOf(atQueue())).toBe(5);
  });

  it("٢) بعد ما اتبعتت والمستند معلّم «اتطبّق»: ٥، مش ١٠", () => {
    // الحفظ كتب الرصيد المخزّن (٥)، والمستند بقى `stock_applied: true`، وصف الطابور لسه موجود
    // لحظة الإرسال. الحركة ما تتعدّش تاني لأنها بقيت جوّه الرصيد.
    const afterSend = applyPendingStock([product("p1", 5)], [flat("purchase", 5, true)] as never);
    expect(qtyOf(afterSend)).toBe(5);
  });

  it("٣) بعد ما الطابور فضى: ٥", () => {
    const empty = applyPendingStock([product("p1", 5)], [], [], [], new Set(["L-1"]));
    expect(qtyOf(empty)).toBe(5);
  });
});
