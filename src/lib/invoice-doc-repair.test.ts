import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { DOC_REPAIR_KEY, readDocRepairState, runInvoiceDocRepair } from "./invoice-doc-repair";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **فاتورة مالهاش بنود لازم تفتح** (٢٩ ديسمبر ٢٠٢٦، قياس البوابة على نسخة مينا: ٣٧٦ فاتورة بلا صف
 * مستند، و`L-CR-16729` فتحت صفحة فاضية تمامًا).
 *
 * القاعدة اللي بنقيسها: كل فاتورة على الجهاز بيبقى لها صف مستند بعد التصليح — ببنودها لو البنود
 * موجودة في مرآة البنود، أو رأس بس لو مالهاش بنود — ومفيش رقم بيتغيّر، والتشغيل التاني ما بيكتبش.
 */

const UID = "u-doc-repair";

const invoice = (over: Partial<Invoice> & { id: string }): Invoice =>
  ({
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "شنودة ادور",
    subtotal: 6887,
    discount: 0,
    total: 6887,
    paid_amount: 0,
    created_at: "2026-12-27T10:00:00.000Z",
    ...over,
  }) as unknown as Invoice;

const line = (invoice_id: string, total: number): InvoiceItem =>
  ({ invoice_id, product_name: "بند", qty: 1, price: total, total }) as unknown as InvoiceItem;

function harness(opts: { invoices: Invoice[]; lines?: InvoiceItem[]; docs?: Set<string> }) {
  const docs = opts.docs ?? new Set<string>();
  const writtenDocs: Array<{ id: string; lines: number; total: number }> = [];
  let reads = 0;
  // كل نداء بنود بيتسجل بمعرّفاته: الدفعة بتسأل عن اللي ليه مستند بس.
  const asked: string[][] = [];
  const deps = {
    uid: UID,
    loadInvoices: async () => {
      reads += 1;
      return opts.invoices;
    },
    linesFor: async (ids: string[]) => {
      asked.push([...ids]);
      return (opts.lines ?? []).filter((l) => ids.includes(String(l.invoice_id)));
    },
    hasDocument: async (id: string) => docs.has(id),
    writeDocument: async (inv: Invoice, lines: InvoiceItem[]) => {
      docs.add(inv.id);
      writtenDocs.push({ id: inv.id, lines: lines.length, total: Number(inv.total) });
      return true;
    },
    batchSize: 2,
    yieldBetween: async () => undefined,
  };
  return { deps, writtenDocs, docs, reads: () => reads, asked };
}

beforeEach(() => {
  localStorage.clear();
});

describe("تصليح صفوف المستندات الناقصة", () => {
  it("فاتورة مالهاش بنود بتاخد رأس بس، والفاتورة اللي بنودها في المرآة بتاخد بنودها", async () => {
    const h = harness({
      invoices: [invoice({ id: "inv-empty" }), invoice({ id: "inv-lines", total: 300, subtotal: 300 })],
      lines: [line("inv-lines", 300)],
    });

    const report = await runInvoiceDocRepair(h.deps);

    expect(report.status).toBe("done");
    expect(report.written).toBe(2);
    expect(report.headerOnly).toBe(1);
    // الرأس بيتنسخ زي ما هو: الإجمالي ما اتغيّرش.
    expect(h.writtenDocs).toEqual([
      { id: "inv-empty", lines: 0, total: 6887 },
      { id: "inv-lines", lines: 1, total: 300 },
    ]);
    expect(readDocRepairState(UID)?.status).toBe("done");
  });

  it("الفاتورة اللي عندها مستند خلاص ما تتلمسش، والتشغيل التاني ما بيكتبش حاجة", async () => {
    const h = harness({
      invoices: [invoice({ id: "inv-a" }), invoice({ id: "inv-b" })],
      docs: new Set(["inv-a"]),
    });

    const first = await runInvoiceDocRepair(h.deps);
    expect(first.written).toBe(1);
    expect(h.writtenDocs.map((d) => d.id)).toEqual(["inv-b"]);
    // **البنود بتتسأل بالمعرّف، للناقص بس**: «inv-a» ليه مستند فما بيتسألش عنه خالص.
    expect(h.asked).toEqual([["inv-b"]]);

    const second = await runInvoiceDocRepair(h.deps);
    expect(second.written).toBe(0);
    expect(h.writtenDocs).toHaveLength(1);
    // العلامة مقفولة: مفيش قراءة تانية خالص.
    expect(h.reads()).toBe(1);
  });

  it("قايمة فاضية = قراءة ما تمّتش ⇒ الحالة تفضل pending والعلامة ما تتقفلش", async () => {
    const h = harness({ invoices: [] });

    const report = await runInvoiceDocRepair(h.deps);

    expect(report.status).toBe("pending");
    expect(readDocRepairState(UID)?.status).toBe("pending");
    expect(localStorage.getItem(DOC_REPAIR_KEY(UID))).toBeTruthy();
  });
});
