import { describe, expect, it } from "vitest";
import { applyPendingStock, mergePendingProducts, pendingAsInvoices, pendingAsProducts } from "./pending";
import { applySavedStockAfterCounts } from "./stock-onhand";
import { attachLinesToInvoices } from "./data";
import type { Invoice, InvoiceItem, Product } from "./types";

/**
 * **سيناريوهات فاتورة الشراء الخمسة** (٢٤ ديسمبر ٢٠٢٦، بلاغ مينا التاني: «فاتورة المشتريات مش
 * بتزوّد المخزون»).
 *
 * الرصيد المعروض = المخزّن (`products.qty`، الافتتاحي/العدّ) + حركة المستندات. التست ده بيمشي بنفس
 * ترتيب `useProductsWithPending` بالحرف: صفوف الطابور تتضم للأصناف، وبعدين حركة المستندات المحفوظة،
 * وبعدين الطابور اللي لسه ما اتحسبش.
 */
function compose(args: {
  data: Product[];
  savedInvoices: Invoice[];
  queue?: Array<{ localId: string; invoice: unknown; items: InvoiceItem[]; kind?: string }>;
  writes?: Array<{ op: string; id?: string | null; payload?: unknown; clientId?: string }>;
  countTimes?: Map<string, number>;
}): Map<string, number> {
  const queue = args.queue ?? [];
  const writes = args.writes ?? [];
  const countTimes = args.countTimes ?? new Map<string, number>();
  const withPendingItems = mergePendingProducts(args.data, pendingAsProducts(writes as never));
  const queuedIds = new Set(queue.map((q) => q.localId));
  const rows = applySavedStockAfterCounts(
    applyPendingStock(withPendingItems, pendingAsInvoices(queue as never), writes as never, queue as never, new Set(args.savedInvoices.map((i) => i.id))),
    args.savedInvoices,
    countTimes,
    queuedIds,
  );
  return new Map((rows as Product[]).map((p) => [p.id, Number(p.qty) || 0]));
}

const item = (product_id: string, qty: number): InvoiceItem => ({ product_id, qty, unit_factor: 1, price: 10, total: qty * 10, discount: 0 }) as unknown as InvoiceItem;
const product = (id: string, qty: number): Product => ({ id, name: `صنف ${id}`, qty } as unknown as Product);
const purchase = (id: string, productId: string, qty: number, partyType = "supplier"): Invoice =>
  ({ id, number: id, invoice_type: "purchase", party_type: partyType, party_id: "s-1", party_name: "مورد", invoice_items: [item(productId, qty)], stock_applied: false, created_at: "2026-12-24T10:00:00.000Z" }) as unknown as Invoice;

function withMirror(rows: Invoice[], lines: InvoiceItem[]): Invoice[] {
  const byInvoice = new Map<string, InvoiceItem[]>();
  for (const it of lines) {
    const key = it?.invoice_id;
    if (!key) continue;
    const bucket = byInvoice.get(key);
    if (bucket) bucket.push(it);
    else byInvoice.set(key, [it]);
  }
  return rows.map((r) => {
    if (r?.invoice_items && r.invoice_items.length > 0) return r;
    const own = byInvoice.get(r.id);
    return own ? { ...r, invoice_items: own } : r;
  });
}

describe("السيناريوهات الخمسة لفاتورة الشراء", () => {
  it("١) شراء ٥ لصنف رصيده ٠ ← ٥", () => {
    const out = compose({ data: [product("p1", 0)], savedInvoices: [purchase("i1", "p1", 5)] });
    expect(out.get("p1")).toBe(5);
  });

  it("٢) تعديل شراء من ٥ لـ٨ ← ٨، مش ١٣", () => {
    const edited = { ...purchase("i1", "p1", 8) };
    const queue = [{ localId: "U-1", kind: "update", invoiceId: "i1", invoice: edited, items: [item("p1", 8)] }];
    const out = compose({ data: [product("p1", 0)], savedInvoices: [edited], queue });
    expect(out.get("p1")).toBe(8);
  });

  it("٣) شراء أوفلاين (في الطابور بس) ← ٥ فورًا", () => {
    const inv = purchase("L-1", "p1", 5);
    const queue = [{ localId: "L-1", invoice: inv, items: [item("p1", 5)] }];
    const out = compose({ data: [product("p1", 0)], savedInvoices: [], queue });
    expect(out.get("p1")).toBe(5);
  });

  it("٤) شراء لمورد (مش عميل) ← ٥", () => {
    const out = compose({ data: [product("p1", 0)], savedInvoices: [purchase("i1", "p1", 5, "supplier")] });
    expect(out.get("p1")).toBe(5);
  });

  it("٥) صنف جديد بيتعمل وقت الحفظ (في طابور الكتابة) ← ٥، مش صفر", () => {
    const writes = [{ op: "product", clientId: "p-new", createdAt: Date.now(), args: { id: null, payload: { name: "صنف جديد", qty: 0 } } }];
    const inv = purchase("L-2", "p-new", 5);
    const queue = [{ localId: "L-2", invoice: inv, items: [item("p-new", 5)] }];
    const out = compose({ data: [], savedInvoices: [], queue, writes });
    expect(out.get("p-new")).toBe(5);
  });

  it("٦) الصف اللي بيوصل بلا بنود (`invoice_items: []`) ما بيحرّكش المخزون — الشكل اللي بيوقّع الرقم", () => {
    const headOnly = { ...purchase("i1", "p1", 5), invoice_items: [] } as unknown as Invoice;
    const out = compose({ data: [product("p1", 0)], savedInvoices: [headOnly] });
    // ده مش سلوك مطلوب — ده إثبات إن المستند لازم يوصل ببنوده، وإلا الشراء يختفي من المخزون.
    expect(out.get("p1")).toBe(0);
  });

  it("٧) القايمة على الجهاز بلا بنود + البنود في مخزنها ← ٥ (وده اللي كان بيطلع ٠)", () => {
    const headOnly = { ...purchase("i1", "p1", 5), invoice_items: [] } as unknown as Invoice;
    const lines = [{ id: "l1", invoice_id: "i1", product_id: "p1", qty: 5, unit_factor: 1, price: 10, total: 50, discount: 0 }] as unknown as InvoiceItem[];
    // قبل الإصلاح: القايمة بتوصل بلا بنود، والحساب على الرأس لوحده = ٠ حركة.
    expect(compose({ data: [product("p1", 0)], savedInvoices: [headOnly] }).get("p1")).toBe(0);
    // بعد الإصلاح: البنود بتتضم من مخزنها قبل الحساب.
    const withLines = attachLinesToInvoices([headOnly], lines, null);
    expect(compose({ data: [product("p1", 0)], savedInvoices: withLines }).get("p1")).toBe(5);
  });

  it("٨) الفاتورة اللي اتولدت للتو سطورها في صفها ومش في مخزن البنود بعد ← ٥ (مش صفر)", () => {
    // نفس منطق الشاشة: السطور الموجودة في الصف بتفضل، والناقصة بس بتاخد من المخزن.
    const fresh = purchase("i9", "p1", 5);
    const serverRow = { ...purchase("i1", "p2", 3), invoice_items: [] } as unknown as Invoice;
    const lines = [{ id: "l1", invoice_id: "i1", product_id: "p2", qty: 3, unit_factor: 1, price: 10, total: 30, discount: 0 }] as unknown as InvoiceItem[];
    const merged = withMirror([fresh, serverRow], lines);
    const out = compose({ data: [product("p1", 0), product("p2", 0)], savedInvoices: merged });
    expect(out.get("p1")).toBe(5);
    expect(out.get("p2")).toBe(3);
  });
});
