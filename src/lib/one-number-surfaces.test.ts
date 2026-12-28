import { describe, expect, it } from "vitest";
import {
  GUARDED_SURFACES,
  allSurfaces,
  invoiceAsOfSurfaces,
  partyBalanceSurfaces,
  partyOwedSurfaces,
  statementAfterCacheClearSurfaces,
  statementOnPageSurfaces,
  stockValueSurfaces,
  type PartyFixture,
  type SurfaceFigure,
} from "./one-number-surfaces";
import type { Cheque, Invoice, Party, Payment, Product } from "./types";
import { mergeVoucherCopies } from "./voucher-copies";

/**
 * **الحارس: كل شاشة بتعرض نفس الرقم** (٢٨ ديسمبر ٢٠٢٦).
 *
 * مش بيحرس دالة — بيحرس **الأسطح**. fixture واحد فيه كل أنواع الحركة اللي بتحصل في المحل، وكل
 * سطح معروف (مكتوب بالإيد في `GUARDED_SURFACES`) بيتسأل عن رقمه، والأرقام بتتقارن.
 *
 * لو اتنين اختلفوا، الفشل بيقول اسمهم والرقمين — مش «expected 300 to be 300».
 */

const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const party = (id: string, opening: number): Party =>
  ({
    id,
    name: id === "c1" ? "شنودة ادور" : "مورد النور",
    phone: "01000000000",
    address: null,
    code: null,
    opening_balance: opening,
    active: true,
    created_at: at(120),
  }) as unknown as Party;

const invoice = (o: Partial<Invoice> & { id: string; party_id: string; total: number; invoice_type: string }): Invoice =>
  ({
    number: o.id,
    party_name: "طرف",
    subtotal: o.total,
    discount: 0,
    extra_total: 0,
    paid_amount: 0,
    refund_cash: 0,
    notes: null,
    stock_applied: true,
    created_at: at(20),
    invoice_items: [],
    ...o,
  }) as unknown as Invoice;

const voucher = (o: Partial<Payment> & { id: string; party_id: string; amount: number }): Payment =>
  ({
    party_type: "customer",
    direction: "in",
    method: "نقدي",
    reference: null,
    group_id: null,
    invoice_id: null,
    notes: null,
    created_at: at(10),
    ...o,
  }) as unknown as Payment;

const cheque = (o: Partial<Cheque> & { id: string; customer_id: string; amount: number; status: string }): Cheque =>
  ({
    cheque_number: o.id,
    bank: null,
    due_date: at(-3).slice(0, 10),
    collected_at: null,
    notes: null,
    ...o,
  }) as unknown as Cheque;

/** عميل: آجل + نقدي + مرتجع + سند مستقل + شيك محصَّل + شيك تحت التحصيل + افتتاحي معلّق. */
const customerInvoices: Invoice[] = [
  invoice({ id: "1001", party_id: "c1", invoice_type: "credit_sale", total: 1000, paid_amount: 400 }),
  invoice({ id: "1002", party_id: "c1", invoice_type: "cash_sale", total: 300, paid_amount: 300, payment_recorded: true } as never),
  invoice({ id: "1003", party_id: "c1", invoice_type: "sale_return", total: 200, refund_cash: 50 }),
];
const customerPayments: Payment[] = [
  voucher({ id: "p1", party_id: "c1", amount: 250 }),
  // شيك محصَّل = سند قبض
  voucher({ id: "p2", party_id: "c1", amount: 100, method: "شيك", reference: "9001" }),
];
const customerCheques: Cheque[] = [
  cheque({ id: "9001", customer_id: "c1", amount: 100, status: "collected" }),
  cheque({ id: "9002", customer_id: "c1", amount: 400, status: "pending" }),
];

const customerFixture: PartyFixture = {
  party: party("c1", 0),
  invoices: customerInvoices,
  payments: customerPayments,
  cheques: customerCheques,
  pendingOpening: 500,
  invoice: customerInvoices[0]!,
};

/** مورد: فاتورة شراء + مرتجع شراء + سند صرف. */
const supplierInvoices: Invoice[] = [
  invoice({ id: "2001", party_id: "s1", invoice_type: "purchase", total: 900, paid_amount: 200 }),
  invoice({ id: "2002", party_id: "s1", invoice_type: "purchase_return", total: 100, refund_cash: 0 }),
];
const supplierPayments: Payment[] = [voucher({ id: "sp1", party_id: "s1", party_type: "supplier", direction: "out", amount: 150 })];

const supplierFixture: PartyFixture = {
  party: party("s1", 0),
  invoices: supplierInvoices,
  payments: supplierPayments,
  cheques: [],
  invoice: supplierInvoices[0]!,
  partyType: "supplier",
};

/** صنف سعره على الكارت صفر وآخر فاتورة شراء بسعر. */
const products = [
  { id: "p1", name: "سكر", unit: "شيكارة", qty: 5, cost_price: 0, sale_price: 100, min_qty: 0, unit2_name: null, unit2_factor: null, unit2_price: null, category_id: null } as unknown as Product,
  { id: "p2", name: "شاي", unit: "علبة", qty: 2, cost_price: 30, sale_price: 50, min_qty: 0, unit2_name: null, unit2_factor: null, unit2_price: null, category_id: null } as unknown as Product,
];
const purchaseCosts = new Map<string, number>([["p1", 40]]);

/** كل الأسطح في عيلة واحدة لازم يكونوا نفس الرقم. الفشل بيسمّي السطحين. */
function expectOneNumber(figures: SurfaceFigure[], family: string) {
  expect(figures.length).toBeGreaterThan(1);
  const first = figures[0]!;
  for (const f of figures.slice(1)) {
    expect(
      `${family}: ${f.surface} = ${f.value} · ${first.surface} = ${first.value}`,
      `«${f.surface}» (${f.where}) بيقول ${f.value} و«${first.surface}» (${first.where}) بيقول ${first.value} — رقمين لنفس الحاجة`,
    ).toBe(`${family}: ${f.surface} = ${first.value} · ${first.surface} = ${first.value}`);
  }
}

describe("حارس الأسطح: كل شاشة لنفس الطرف بتعرض نفس الرقم", () => {
  it("عميل (آجل + نقدي + مرتجع + سند + شيك محصَّل + شيك تحت التحصيل + افتتاحي معلّق)", () => {
    expectOneNumber(partyBalanceSurfaces(customerFixture), "الرصيد");
    expectOneNumber(invoiceAsOfSurfaces(customerFixture), "رصيد الفاتورة");
    expectOneNumber(partyOwedSurfaces(customerFixture), "المستحق");
  });

  it("مورد (شراء + مرتجع شراء + سند صرف)", () => {
    expectOneNumber(partyBalanceSurfaces(supplierFixture), "الرصيد");
    expectOneNumber(invoiceAsOfSurfaces(supplierFixture), "رصيد الفاتورة");
    expectOneNumber(partyOwedSurfaces(supplierFixture), "المستحق");
  });

  it("قيمة المخزون: الشاشة والورق والواتساب والمخازن", () => {
    expectOneNumber(stockValueSurfaces(products, purchaseCosts), "قيمة المخزون");
  });

  it("الشاشات المحروسة مكتوبة بالإيد، ومفيش شاشة بتعدّي", () => {
    // القايمة دي مقصودة بالإيد: شاشة جديدة لازم تتضاف هنا. لو الحارس اتوسّع لسطح جديد، السطر ده
    // بيفشل لحد ما يتكتب اسمه.
    expect([...GUARDED_SURFACES].sort()).toEqual(
      [
        "التحصيلات",
        "الرصيد الختامي",
        "الحساب كله",
        "كشف الحساب بعد مسح الكاش",
        "كشف الحساب على صفحة",
        "الرئيسية",
        "الورق/PDF",
        "المخازن",
        "تذكير الواتساب",
        "شاشة الفاتورة",
        "قايمة العملاء",
        "رسالة الواتساب",
        "كشف الحساب",
        "ملف الإكسل",
      ].sort(),
    );
  });

  it("كل سطح محروس بيتسأل فعلًا في الحارس", () => {
    const asked = new Set(allSurfaces(customerFixture, products, purchaseCosts).map((s) => s.surface.split(" — ")[0]!));
    for (const surface of GUARDED_SURFACES) {
      expect(asked.has(surface), `«${surface}» في القايمة المحروسة ومش بيتسأل`).toBe(true);
    }
  });
});

describe("سجل الشاشات: مفيش شاشة بتعدّي من غير تسجيل", () => {
  it("كل ملف في src/routes مكتوب في السجل — يا أسطح، يا سبب إنه مش شاشة أرقام", async () => {
    const { readdirSync } = await import("node:fs");
    const { ROUTE_REGISTRY } = await import("./one-number-surfaces");
    const onDisk: string[] = [];
    for (const dir of ["src/routes", "src/routes/_authenticated"]) {
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".tsx") || name.includes(".test.")) continue;
        onDisk.push(dir === "src/routes" ? name : `_authenticated/${name}`);
      }
    }
    const registered = new Map(ROUTE_REGISTRY.map((e) => [e.route, e]));
    const missing = onDisk.filter((r) => !registered.has(r));
    expect(missing, `شاشات مش مسجّلة في ROUTE_REGISTRY: ${missing.join(" · ")}`).toEqual([]);
    // والعكس: سطر في السجل لشاشة اتشالت.
    const gone = [...registered.keys()].filter((r) => !onDisk.includes(r));
    expect(gone, `سطور في السجل لشاشات مش موجودة: ${gone.join(" · ")}`).toEqual([]);
    // وكل سطر لازم يقول حاجة: أسطح أو سبب.
    const empty = ROUTE_REGISTRY.filter((e) => !(e.surfaces?.length || e.noNumbers?.trim()));
    expect(empty.map((e) => e.route)).toEqual([]);
  });
});


/**
 * **الحالتين اللي ضربوا مينا ليلة ٢٧–٢٨ ديسمبر.**
 *
 * الأول (الكاش القديم) اتصلح في `voucher-copies.ts` وبقى تست عادي بيحرس القاعدة.
 * التاني (الصفحة المقطوعة) لسه مفتوح: `it.fails` بيثبت إن العيب موجود، وأول ما الإصلاح ينزل
 * بيتحوّل لفشل بيقول «شيل `.fails` وسيبه يحرس».
 */
describe("الحالتين الحيّتين: الكاش المقطوع والصفحة المقطوعة", () => {
  const staleCopy: Payment = { ...customerPayments[0]!, amount: 200 } as Payment; // النسخة القديمة في القايمة العامة

  it("الكشف بعد مسح الكاش = الحساب كله (حالة محمود عليان)", () => {
    const f: PartyFixture = { ...customerFixture, stalePayments: [staleCopy] };
    const figures = statementAfterCacheClearSurfaces(f);
    const [statement, ledger] = figures;
    expect(
      `${statement!.surface} = ${statement!.value} · ${ledger!.surface} = ${ledger!.value}`,
      `الكشف بيقول ${statement!.value} والحساب ${ledger!.value} — قاعدتا الدمج متعاكستان`,
    ).toBe(`${statement!.surface} = ${ledger!.value} · ${ledger!.surface} = ${ledger!.value}`);
  });

  it.fails("الرصيد الختامي على قايمة مقطوعة = الحساب كله", () => {
    // الشاشة شافت سندين بس؛ الحساب فيه تلاتة (السقف ٢٠٠ في offline-cache.ts:1395).
    const truncated: PartyFixture = {
      ...customerFixture,
      payments: customerPayments.slice(0, 1),
      allPayments: customerPayments,
    };
    const figures = statementOnPageSurfaces(truncated);
    const [page, ledger] = figures;
    expect(
      `${page!.surface} = ${page!.value} · ${ledger!.surface} = ${ledger!.value}`,
      `الختامي ${page!.value} والحساب ${ledger!.value} — الرقم اتحسب على صفحة مش على الحساب`,
    ).toBe(`${page!.surface} = ${ledger!.value} · ${ledger!.surface} = ${ledger!.value}`);
  });
});


describe("قاعدة نسخ السند الواحد", () => {
  const row = (o: Record<string, unknown>) => ({ party_type: "customer", party_id: "c1", direction: "in", method: "نقدي", amount: 100, ...o }) as never;

  it("الأحدث updated_at يكسب، في أي ترتيب", () => {
    const older = row({ id: "v1", amount: 100, updated_at: "2026-12-20T10:00:00Z" });
    const newer = row({ id: "v1", amount: 400, updated_at: "2026-12-27T10:00:00Z" });
    expect(mergeVoucherCopies([older], [newer])[0]!.amount).toBe(400);
    expect(mergeVoucherCopies([newer], [older])[0]!.amount).toBe(400);
  });

  it("تعادل أو تاريخ ناقص ⇒ صفوف الطرف تكسب", () => {
    expect(mergeVoucherCopies([row({ id: "v1", amount: 400 })], [row({ id: "v1", amount: 100 })])[0]!.amount).toBe(400);
    const same = row({ id: "v1", amount: 100, updated_at: "2026-12-27T10:00:00Z" });
    expect(mergeVoucherCopies([row({ id: "v1", amount: 400, updated_at: "2026-12-27T10:00:00Z" })], [same])[0]!.amount).toBe(400);
  });

  it("معرّفين مختلفين مستندين مختلفين — ما يتخلطوش أبدًا", () => {
    const merged = mergeVoucherCopies([row({ id: "v1", amount: 400 })], [row({ id: "v2", amount: 100 })]);
    expect(merged.map((r) => r.id).sort()).toEqual(["v1", "v2"]);
    expect(merged).toHaveLength(2);
  });

  it("السند اللي في نسخة واحدة بيفضل موجود", () => {
    expect(mergeVoucherCopies([row({ id: "v1" })], [row({ id: "v2" }), row({ id: "v3" })])).toHaveLength(3);
  });
});
