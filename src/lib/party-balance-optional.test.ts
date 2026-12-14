import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { PartyBalancesRows } from "./accounting";
import { partyBalanceMapOf } from "./pending";
import type { Invoice, Party, Payment } from "./types";

const customer = { id: "c1", name: "ابناء ابو المكارم المزروه", opening_balance: 0, credit_limit: 0 } as unknown as Party;
const invoice = { id: "i1", party_id: "c1", invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: "2026-12-01T10:00:00Z" } as unknown as Invoice;
const payment = { id: "p1", party_id: "c1", party_type: "customer", direction: "in", amount: 200, created_at: "2026-12-05T10:00:00Z" } as unknown as Payment;

describe("خريطة الأرصدة من صفوف الجهاز", () => {
  it("بتجمع الفواتير والمدفوعات وبتشيل الرصيد الافتتاحي", () => {
    const view = partyBalanceMapOf({
      server: { rows: [] } as unknown as PartyBalancesRows,
      serverInvoices: [invoice],
      serverPayments: [payment],
      customers: [customer],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
    });
    expect(view.map.get("customer:c1")).toBe(800);
    expect(view.withOpening).toBe(true);
  });

  it("الرصيد الافتتاحي بيتحسب مرة واحدة", () => {
    const withOpening = { ...customer, opening_balance: 250 } as unknown as Party;
    const view = partyBalanceMapOf({
      server: { rows: [] } as unknown as PartyBalancesRows,
      serverInvoices: [invoice],
      serverPayments: [],
      customers: [withOpening],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
    });
    expect(view.map.get("customer:c1")).toBe(1250);
  });
});

describe("الرصيد في ليستة الأسماء مش بيتستنى", () => {
  const pendingSrc = readFileSync(resolve(process.cwd(), "src/lib/pending.ts"), "utf8");
  const screenSrc = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

  it("الهوك اللي بيقرا من الكاش مش بينزّل حاجة", () => {
    const hook = pendingSrc.slice(pendingSrc.indexOf("export function usePartyBalanceMapIfReady"));
    const body = hook.slice(0, hook.indexOf("export ", 10) === -1 ? hook.length : hook.indexOf("\nexport ", 10));
    // الستة مصادر كلها `enabled: false`: مفيش أي طلب شبكة من الهوك ده.
    expect((body.match(/enabled: false/g) ?? []).length).toBe(6);
  });

  it("شاشة الفاتورة بتستخدم الهوك غير المحجوز، مش المحجوز", () => {
    expect(screenSrc).toMatch(/usePartyBalanceMapIfReady\(\)/);
    expect(screenSrc).not.toMatch(/[^f]usePartyBalanceMap\(\)/);
  });

  it("غياب الأرصدة معناه «مفيش رصيد في الليستة»، مش انتظار", () => {
    expect(screenSrc).toMatch(/const balancesMissing = balanceView === null;/);
  });
});
