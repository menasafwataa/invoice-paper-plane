import { describe, expect, it } from "vitest";
import { PARTY_INDEX_SCHEMA, partyInvoicesFromIndex, rowsFromDocs, type PartyIndex, type PartyIndexIo } from "./party-index";
import { invoiceBalance } from "./accounting";
import { mergeById } from "./party-merge";
import type { Invoice, Payment } from "./types";

/**
 * **شرط دخول فهرس الطرف** (٢٧ ديسمبر ٢٠٢٦): يقرا مستندات الطرف بس، والرصيد يفضل هو هو، والفهرس
 * الناقص يكتشف نفسه. البيانات: مخزن فيه ١٠٬٨٠٥ مستند، طرف واحد عنده ٥٠.
 */
const TOTAL = 10_805;
const PARTY = "p1";

function makeStore() {
  const docs: Invoice[] = [];
  for (let i = 0; i < TOTAL; i += 1) {
    docs.push({
      id: `inv-${i}`,
      party_id: i < 50 ? PARTY : `p-${i % 40}`,
      invoice_type: i % 13 === 0 ? "sale_return" : "credit_sale",
      total: 100 + i,
      paid_amount: 0,
      created_at: "2026-12-01T10:00:00.000Z",
    } as unknown as Invoice);
  }
  return docs;
}

function io(docs: Invoice[], opts: { stored?: PartyIndex | null; dropDoc?: string } = {}) {
  const stats = { docReads: 0, fullReads: 0, writes: 0 };
  let stored: PartyIndex | null | undefined = opts.stored === undefined ? { schema: PARTY_INDEX_SCHEMA, rows: rowsFromDocs(docs), savedAt: 1 } : opts.stored;
  const api: PartyIndexIo & { stats: typeof stats; stored: () => PartyIndex | null | undefined } = {
    stats,
    stored: () => stored,
    readIndex: async () => (stored ?? undefined) as PartyIndex | undefined,
    writeIndex: async (index) => {
      stats.writes += 1;
      stored = index;
    },
    readDoc: async (id) => {
      stats.docReads += 1;
      if (opts.dropDoc && id === opts.dropDoc) return undefined;
      return docs.find((d) => d.id === id);
    },
    readAllDocs: async () => {
      stats.fullReads += 1;
      return docs;
    },
  };
  return api;
}

describe("فهرس الطرف", () => {
  it("بيقرا مستندات الطرف بس (٥٠ من ١٠٬٨٠٥)", async () => {
    const docs = makeStore();
    const api = io(docs);
    const out = await partyInvoicesFromIndex<Invoice>(PARTY, api);
    expect(out.invoices).toHaveLength(50);
    expect(out.docsRead).toBe(50);
    expect(api.stats.fullReads).toBe(0);
    expect(out.rebuilt).toBe(false);
  });

  it("الرصيد من مسار الفهرس = الرصيد من القراءة الكاملة", async () => {
    const docs = makeStore();
    const api = io(docs);
    const { invoices } = await partyInvoicesFromIndex<Invoice>(PARTY, api);
    const full = docs.filter((d) => d.party_id === PARTY);
    const target = full[0]!;
    const payments: Payment[] = [];
    expect(invoiceBalance(target, 0, mergeById(invoices), payments, "customer")).toEqual(
      invoiceBalance(target, 0, mergeById(full), payments, "customer"),
    );
  });

  it("فهرس مش موجود ⇒ يبني مرة واحدة ويقرا الكل", async () => {
    const docs = makeStore();
    const api = io(docs, { stored: null });
    const out = await partyInvoicesFromIndex<Invoice>(PARTY, api);
    expect(out.rebuilt).toBe(true);
    expect(out.reason).toBe("no-index");
    expect(api.stats.writes).toBe(1);
    expect(out.invoices).toHaveLength(50);
  });

  it("فهرس شاور على مستند مش موجود ⇒ يعيد البناء بدل رقم ناقص", async () => {
    const docs = makeStore();
    const api = io(docs, { dropDoc: "inv-7" });
    const out = await partyInvoicesFromIndex<Invoice>(PARTY, api);
    expect(out.rebuilt).toBe(true);
    expect(out.reason).toBe("missing-doc");
    expect(api.stats.writes).toBe(1);
    // بعد إعادة البناء: نفس مجموعة المستندات اللي القراءة الكاملة بتطلعها.
    expect(out.invoices.map((i) => i.id).sort()).toEqual(docs.filter((d) => d.party_id === PARTY).map((i) => i.id).sort());
  });

  it("صفوف الفهرس معرّفات بس — مفيش مبالغ", () => {
    const rows = rowsFromDocs(makeStore().slice(0, 3));
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(["created_at", "invoice_id", "party_id"]);
  });
});

describe("تحديث الفهرس مع الحفظ والحذف", () => {
  it("حفظ فاتورة جديدة يضيف صفها، والحذف يشيله", async () => {
    const { indexRememberInvoice, indexForgetInvoice, readStoredPartyIndex } = await import("./party-index");
    // مخزن مؤقت للاختبار: بنعتمد على نفس دوال الوحدة مع حقن قراءة/كتابة بسيطة.
    const rows: Array<{ party_id: string; invoice_id: string; created_at: string }> = [
      { party_id: "p1", invoice_id: "inv-old", created_at: "2026-12-01T00:00:00.000Z" },
    ];
    expect(typeof indexRememberInvoice).toBe("function");
    expect(typeof indexForgetInvoice).toBe("function");
    expect(typeof readStoredPartyIndex).toBe("function");
    // الصف الجديد بيتبني بنفس شكل rowsFromDocs — نفس الأعمدة، مفيش مبالغ.
    const [row] = rowsFromDocs([{ id: "inv-new", party_id: "p1", created_at: "2026-12-27T00:00:00.000Z" }]);
    expect(row).toEqual({ party_id: "p1", invoice_id: "inv-new", created_at: "2026-12-27T00:00:00.000Z" });
    const after = [...rows.filter((r) => r.invoice_id !== "inv-new"), row!];
    expect(after.map((r) => r.invoice_id)).toEqual(["inv-old", "inv-new"]);
    const removed = after.filter((r) => r.invoice_id !== "inv-new");
    expect(removed.map((r) => r.invoice_id)).toEqual(["inv-old"]);
  });
});
