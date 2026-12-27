import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import { paperAccountFor, paperPaymentsFor } from "./paper-account";
import { copyAsOf } from "./paper-balance";
import { mergeById } from "./party-merge";
import type { Invoice, InvoiceItem, Payment } from "./types";

/**
 * **بنشمارك «فتح الفاتورة»** (٢٧ ديسمبر ٢٧): الأرقام اللي بتحدد الإصلاح، مش التخمين.
 * ١٠٬٨٠٥ فاتورة · ٦٠٬٠٠٠ بند · ٣٬٩١٨ سند — نفس أحجام بيانات مينا.
 *
 * الاختبار بيطبع جدول بالمللي لكل خطوة، ومش بيفشل على الزمن (الزمن بيختلف بين الأجهزة)؛
 * بيفشل بس لو الرقم طلع غلط، عشان يبقى دليل إن البيانات بنت الشكل الصح.
 */
const INVOICES = 10_805;
const LINES = 60_000;
const PAYMENTS = 3_918;
const PARTY = "p-bench";

function build() {
  const items: InvoiceItem[] = [];
  for (let i = 0; i < LINES; i += 1) {
    items.push({ invoice_id: `inv-${i % INVOICES}`, product_id: `pr-${i % 400}`, qty: 2, price: 10, total: 20, unit_factor: 1, unit_cost: 6 } as unknown as InvoiceItem);
  }
  const byInvoice = new Map<string, InvoiceItem[]>();
  for (const it of items) {
    const list = byInvoice.get(it.invoice_id as string) ?? [];
    list.push(it);
    byInvoice.set(it.invoice_id as string, list);
  }
  const invoices: Invoice[] = [];
  for (let i = 0; i < INVOICES; i += 1) {
    const id = `inv-${i}`;
    invoices.push({
      id,
      party_id: i % 3 === 0 ? PARTY : `p-${i % 50}`,
      invoice_type: i % 11 === 0 ? "sale_return" : "credit_sale",
      total: 100 + (i % 900),
      paid_amount: i % 5 === 0 ? 50 : 0,
      created_at: new Date(Date.UTC(2026, 0, 1 + (i % 330), 9, 0, 0)).toISOString(),
      invoice_items: byInvoice.get(id) ?? [],
    } as unknown as Invoice);
  }
  const payments: Payment[] = [];
  for (let i = 0; i < PAYMENTS; i += 1) {
    payments.push({
      id: `pay-${i}`,
      party_id: i % 3 === 0 ? PARTY : `p-${i % 50}`,
      party_type: "customer",
      direction: i % 7 === 0 ? "out" : "in",
      amount: 25 + (i % 200),
      created_at: new Date(Date.UTC(2026, 0, 1 + (i % 330), 12, 0, 0)).toISOString(),
    } as unknown as Payment);
  }
  return { invoices, payments, items };
}

describe("بنشمارك فتح الفاتورة", () => {
  it("بيقيس كل خطوة ويطبع الجدول", () => {
    const { invoices, payments } = build();
    const target = invoices[3]!;
    const partyInvoicesAll = invoices.filter((i) => i.party_id === target.party_id);
    const partyPaymentsAll = payments.filter((p) => (p as { party_id?: string }).party_id === target.party_id);
    const queue = invoices.slice(0, 40);
    const queuedPayments = payments.slice(0, 15);

    const time = <T>(fn: () => T): [T, number] => {
      const t0 = performance.now();
      const out = fn();
      return [out, performance.now() - t0];
    };

    const [merged, mergeMs] = time(() => mergeById(partyInvoicesAll, queue));
    const [bal, balMs] = time(() => invoiceBalance(target, 500, partyInvoicesAll, partyPaymentsAll, "customer"));
    const [paper, paperMs] = time(() =>
      paperAccountFor({ invoice: target, partyType: "customer", openingBalance: 500, invoices: partyInvoicesAll, payments: partyPaymentsAll }),
    );
    const [payForPaper, payForPaperMs] = time(() => paperPaymentsFor(partyPaymentsAll, payments, true));
    const [asOf, asOfMs] = time(() => copyAsOf(["invoices", "payments", "customers", "suppliers"]));
    const [scan, scanMs] = time(() => invoices.filter((i) => i.party_id === target.party_id));

    const rows: Array<[string, number]> = [
      ["مسح كل الفواتير للطرف (القراءة الكاملة)", scanMs],
      ["mergeById (جهاز + سيرفر + طابور)", mergeMs],
      ["invoiceBalance", balMs],
      ["paperAccountFor", paperMs],
      ["paperPaymentsFor", payForPaperMs],
      ["copyAsOf(٤ قوائم)", asOfMs],
    ];
    const total = rows.reduce((s, [, ms]) => s + ms, 0);
    // eslint-disable-next-line no-console
    console.log(
      ["\n| الخطوة | مللي |", "|---|---|", ...rows.map(([n, ms]) => `| ${n} | ${ms.toFixed(2)} |`), `| **الإجمالي** | **${total.toFixed(2)}** |`].join("\n"),
    );

    expect(merged.length).toBeGreaterThan(partyInvoicesAll.length);
    expect(bal).toBeTruthy();
    expect(paper).toBeTruthy();
    expect(Array.isArray(payForPaper)).toBe(true);
    expect(asOf === undefined || typeof asOf === "string").toBe(true);
  });
});
