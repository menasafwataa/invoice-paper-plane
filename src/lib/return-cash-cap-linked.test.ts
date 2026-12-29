import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linkedPaidToInvoice, paidOnInvoice } from "./accounting";
import { refundPlan } from "./return-refund";

/**
 * **سقف ردّ الكاش على السيرفر لازم يساوي سقف الشاشة** (٣٠ ديسمبر ٢٠٢٦).
 *
 * الشاشة بتحسب المتاح للرد من `paidOnInvoice(source) + linkedPaidToInvoice(source)`، والسيرفر كان
 * بيحسبه من `paid_amount` لوحده. فاتورة مدفوعة بسند مربوط (مدفوعها على الفاتورة صفر) كانت بتسمح
 * برد كاش على الشاشة، والسيرفر يكتب `refund_cash = 0` وما يخرجش فلوس من الخزنة — الحساب ينقص
 * والكاش اللي العميل خده مش مسجّل. الحارس ده بيمسك الاتنين: نص الميجريشن، والحساب بالرقم.
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

function newestSaveInvoiceOnce(): string {
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const text = readFileSync(join(MIGRATIONS, String(files[i])), "utf8");
    if (text.includes("save_invoice_once")) return text;
  }
  throw new Error("no migration defines save_invoice_once");
}

/** نص السقف زي ما هو في الميجريشن الأخير. */
const sql = newestSaveInvoiceOnce();

/**
 * نفس معادلة SQL بالحرف، للتحقق بالرقم: مدفوع الفاتورة + السندات المربوطة بالاتجاه − اللي اترد.
 * (الاتجاه الطبيعي للعميل `in` وللمورد `out`، والسند المعاكس بيخصم.)
 */
function serverCap(o: {
  paidAmount: number;
  partyType: "customer" | "supplier";
  linked: { amount: number; direction?: "in" | "out" | null; party_type: "customer" | "supplier" }[];
  alreadyRefundedCash: number;
}): number {
  const normal = o.partyType === "customer" ? "in" : "out";
  const linked = o.linked.reduce((sum, p) => {
    const dir = p.direction ?? (p.party_type === "customer" ? "in" : "out");
    return dir === normal ? sum + p.amount : sum - p.amount;
  }, 0);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return r2(o.paidAmount + linked - o.alreadyRefundedCash);
}

describe("سقف ردّ الكاش: السيرفر = الشاشة", () => {
  it("الميجريشن الأخير بياخد السندات المربوطة في الحساب", () => {
    expect(sql).toContain("p.invoice_id = s.id");
    expect(sql).toMatch(/coalesce\(s\.paid_amount, 0\)\s*\+ coalesce/);
  });

  it("الميجريشن الأخير لسه بيخصم الكاش اللي اترد قبل كده", () => {
    expect(sql).toContain("sum(coalesce(r.refund_cash, 0))");
    expect(sql).toContain("r.ref_invoice_id = s.id");
  });

  it("فاتورة شراء مدفوعة بسند مربوط: الشاشة والسيرفر يسمحوا بنفس الكاش", () => {
    const source = {
      invoice_type: "purchase",
      total: 5940,
      paid_amount: 0,
      payment_recorded: true,
    };
    const linked = [{ amount: 158.5, direction: "out" as const, party_type: "supplier" as const }];
    const screenPaid =
      paidOnInvoice(source) +
      linkedPaidToInvoice("inv-1", [{ invoice_id: "inv-1", ...linked[0] }] as never, "supplier");
    const screen = refundPlan({ returnTotal: 500, paidOnSource: screenPaid, wantsCash: true });
    const server = serverCap({ paidAmount: 0, partyType: "supplier", linked, alreadyRefundedCash: 0 });
    expect(screenPaid).toBe(158.5);
    expect(screen).toEqual({ kind: "cash", cashAmount: 158.5 });
    expect(server).toBe(158.5);
  });

  it("القديم (مدفوع على الفاتورة لوحده) كان بيطلع صفر — ده اللي اتصلح", () => {
    expect(serverCap({ paidAmount: 0, partyType: "supplier", linked: [], alreadyRefundedCash: 0 })).toBe(0);
  });

  it("سند استرداد مربوط بيقلّل المتاح مش بيزوّده", () => {
    const linked = [
      { amount: 1000, direction: "in" as const, party_type: "customer" as const },
      { amount: 200, direction: "out" as const, party_type: "customer" as const },
    ];
    expect(serverCap({ paidAmount: 0, partyType: "customer", linked, alreadyRefundedCash: 0 })).toBe(800);
  });

  it("الكاش اللي اترد قبل كده على نفس الفاتورة بيتخصم من السقف", () => {
    const linked = [{ amount: 1000, direction: "in" as const, party_type: "customer" as const }];
    expect(serverCap({ paidAmount: 0, partyType: "customer", linked, alreadyRefundedCash: 300 })).toBe(700);
  });

  it("سند بلا اتجاه بيتعامل بالاتجاه الطبيعي للطرف", () => {
    const linked = [{ amount: 400, direction: null, party_type: "supplier" as const }];
    expect(serverCap({ paidAmount: 100, partyType: "supplier", linked, alreadyRefundedCash: 0 })).toBe(500);
  });
});
