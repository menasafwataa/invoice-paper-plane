import { beforeEach, describe, expect, it } from "vitest";
import { unionByFreshness } from "./data";
import { offlineStorageKey, readSavedEntryNamed, resetOfflineCacheForTests, serializeSnapshot } from "./offline-cache";
import { flushPendingLocalInvoices, rememberLocalInvoice } from "./invoice-cache";
import { invoiceStockMovements, productDeltas } from "./local-ledger";
import { devicePartyBalances } from "./party-balances";
import type { Invoice, InvoiceItem, Payment } from "./types";

/**
 * **المرتجع بيفضل بعد إعادة الفتح** (٢٢ ديسمبر ٢٠٢٦، سؤال مينا: «المرتجع بيتسجل ويتفضل؟»).
 *
 * الاختبار بيحفظ مرتجع في نسخة الجهاز، وبعدين **يقرا من النسخة من جديد** (زي إعادة فتح البرنامج)
 * ويتأكد إن الرصيد والمخزون لسه فيهم المرتجع.
 */
let USER = "u-return";

const line = (productId: string, qty: number): InvoiceItem =>
  ({ id: `l-${productId}-${qty}`, invoice_id: "r1", product_id: productId, product_name: "صنف", qty, price: 100, total: qty * 100, unit_factor: 1 }) as unknown as InvoiceItem;

const sale = {
  id: "s1",
  number: "CS-00001",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل",
  total: 1000,
  paid_amount: 0,
  created_at: "2026-12-20T09:00:00.000Z",
  invoice_items: [line("p1", 10)],
} as unknown as Invoice;

const saleReturn = {
  id: "r1",
  number: "SR-00001",
  invoice_type: "sale_return",
  party_id: "c1",
  party_name: "عميل",
  total: 300,
  paid_amount: 0,
  refund_cash: 0,
  created_at: "2026-12-21T09:00:00.000Z",
  invoice_items: [line("p1", 3)],
} as unknown as Invoice;

const seeded = (snap: Record<string, { data: unknown; savedAt: number }>) =>
  localStorage.setItem(offlineStorageKey(USER), serializeSnapshot(snap as never));

/**
 * **القراءة بنفس طريقة الشاشة** (٣١ ديسمبر ٢٠٢٦): التست كان بيقرا اسم واحد (`invoices`) ويستنى
 * المرتجع فيه. والحفظ بيكتب الاسم **المقيّد** `invoices:<scope>` (`invoice-cache.ts:971`)، فالصف
 * موجود على الجهاز والتست بيبص في اسم تاني — الفحص على `main` عند `7b3e941` بيطلع نفس الفشلين،
 * يعني مفيش انحدار، التست بيقيس اسم مش المسار.
 *
 * الشاشة بتقرا **اتحاد خمس أسماء** وترتّب بأحدث كتابة (`data.ts` → `invoicesForScreen`):
 * `invoices_saved` · `invoices:<scope>` · `invoices` · `invoices_full:<scope>` · `invoices_full`،
 * والدمج بـ`unionByFreshness` نفسه. الاختبار بيقرا بنفس الاتحاد، مش باسم واحد.
 */
const screenNames = async (): Promise<string[]> => {
  const { scopeKey } = await import("./rep-scope");
  return ["invoices_saved", `invoices:${scopeKey()}`, "invoices", `invoices_full:${scopeKey()}`, "invoices_full"];
};

const readLikeTheScreen = async (): Promise<Invoice[]> => {
  const lists: Array<{ rows?: Invoice[]; savedAt: number }> = [];

  for (const name of await screenNames()) {
    const stamped = await readSavedEntryNamed<Invoice[]>(USER, name).catch(() => undefined);
    const rows = Array.isArray(stamped?.data) ? stamped!.data : undefined;
    lists.push(rows ? { rows, savedAt: stamped?.savedAt ?? 0 } : { savedAt: stamped?.savedAt ?? 0 });
  }
  return unionByFreshness(lists);
};

beforeEach(() => {
  USER = `u-return-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("المرتجع بعد إعادة الفتح", () => {
  it("الفاتورة الأصلية في النسخة، والمرتجع بيتحفظ — وبعد القراءة من جديد الاتنين موجودين", async () => {
    seeded({
      invoices: { data: [sale], savedAt: 1 },
      invoice_items: { data: [line("p1", 10)], savedAt: 1 },
    });
    resetOfflineCacheForTests();

    await rememberLocalInvoice(USER, saleReturn);
    // **قوايم الجهاز بتتكتب بعد الحفظ** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠): الكتابة اتنقلت بره
    // مسار الحفظ، فالاختبار بينتظر الدورة اللي بتكتبها — الحارس زي ما هو، التوقيت بقى لاحق.
    await flushPendingLocalInvoices();

    // «إعادة الفتح»: قراءة جديدة من نسخة الجهاز.
    resetOfflineCacheForTests();
    const invoices = await readLikeTheScreen();
    expect(invoices.map((i) => i.id).sort()).toEqual(["r1", "s1"]);
    const stored = invoices.find((i) => i.id === "r1");
    expect(stored?.invoice_type).toBe("sale_return");
    expect(stored?.invoice_items?.length).toBe(1);
  });

  it("وبالقراءة من النسخة: الرصيد ٧٠٠ والمخزون رجع ٣", async () => {
    seeded({ invoices: { data: [sale], savedAt: 1 } });
    resetOfflineCacheForTests();
    await rememberLocalInvoice(USER, saleReturn);
    // **قوايم الجهاز بتتكتب بعد الحفظ** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠): الكتابة اتنقلت بره
    // مسار الحفظ، فالاختبار بينتظر الدورة اللي بتكتبها — الحارس زي ما هو، التوقيت بقى لاحق.
    await flushPendingLocalInvoices();
    resetOfflineCacheForTests();
    const invoices = await readLikeTheScreen();

    const balance = devicePartyBalances({ customers: [{ id: "c1", opening_balance: 0 } as never], suppliers: [], invoices, payments: [] as Payment[] }).get("customer:c1");
    expect(balance).toBe(700);

    const delta = productDeltas(invoiceStockMovements(saleReturn, saleReturn.invoice_items ?? [])).get("p1");
    expect(delta).toBe(3);
  });
});
