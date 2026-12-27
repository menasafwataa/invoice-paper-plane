import { describe, expect, it } from "vitest";
import { buildReport, salesBreakdown } from "./accounting";
import { withLinesFromHeaders } from "./data";
import type { Invoice } from "./types";

/**
 * **مصدر واحد لـ«مين الفواتير الموجودة»** (٢٧ ديسمبر ٢٠٢٦).
 *
 * العيب: الرئيسية وشاشة الفواتير بيقروا `invoicesQuery` (اتحاد مخازن الجهاز + صفوف المستندات +
 * الطابور)، والتقرير كان بياخد عضويته من **مرآة البنود**، والمرآة بتتكتب من رد السيرفر بس.
 * فصف على الجهاز ما رجعش من السيرفر (المستورد) كان يظهر في الفواتير ويغيب عن التقرير، وصف اتشال
 * من السيرفر كان يفضل في التقرير بعد ما اختفى من الرئيسية.
 *
 * الإصلاح: العضوية من `invoicesQuery`، والمرآة/السيرفر للبنود بس (`withLinesFromHeaders`).
 * التستات دي بتثبت: (١) الأرقام ما اتغيّرتش على نفس البيانات، (٢) التلات حالات بقت رقم واحد،
 * (٣) المرتجع مش بيدخل «بيع» مرتين.
 */
const at = "2026-12-10T10:00:00Z";

const inv = (over: Record<string, unknown>) =>
  ({
    id: "x",
    company_id: "co",
    party_id: "c-1",
    party_name: "عميل",
    discount: 0,
    paid_amount: 0,
    created_at: at,
    invoice_items: [],
    ...over,
  }) as unknown as Invoice;

const line = (over: Record<string, unknown>) =>
  ({ id: "l", invoice_id: "x", qty: 1, price: 0, total: 0, ...over }) as unknown as Invoice["invoice_items"][number];

// فاتورتين بيع (٣٬١٥٠) + مرتجع (١٠٠) + فاتورة شراء (٥٠٠) — نفس حالة القياس اللي على اللايف.
const s1 = inv({
  id: "s1", invoice_type: "credit_sale", total: 2000, subtotal: 2000,
  invoice_items: [line({ id: "l1", invoice_id: "s1", qty: 2, price: 1000, total: 2000 })],
});
const s2 = inv({
  id: "s2", invoice_type: "cash_sale", total: 1150, subtotal: 1150,
  invoice_items: [line({ id: "l2", invoice_id: "s2", qty: 1, price: 1150, total: 1150 })],
});
const r1 = inv({ id: "r1", invoice_type: "sale_return", total: 100, subtotal: 100 });
const p1 = inv({ id: "p1", invoice_type: "purchase", party_id: "sup-1", total: 500, subtotal: 500 });

/** نفس الصفوف برؤوس بس — زي ما `invoicesQuery` بترجّعها (من غير بنود). */
const headsOnly = (rows: Invoice[]) => rows.map((r) => ({ ...r, invoice_items: [] }) as Invoice);

describe("قايمة التقرير: العضوية من invoicesQuery والبنود من المرآة", () => {
  it("بصمة الأرقام قبل/بعد: نفس الفواتير ⇒ نفس التقرير بالحرف", () => {
    const oldWay = [s1, s2, r1, p1]; // مرآة البنود كما هي
    const newWay = withLinesFromHeaders(headsOnly(oldWay), oldWay, null); // القايمة الجديدة
    expect(newWay.map((r) => r.id).sort()).toEqual(oldWay.map((r) => r.id).sort());
    expect(buildReport(newWay, [], [], "all")).toEqual(buildReport(oldWay, [], [], "all"));
  });

  it("فاتورة على الجهاز ومش راجعة من السيرفر (المستورد): بتظهر في التقرير زي الفواتير", () => {
    const imported = inv({ id: "imp-1", invoice_type: "credit_sale", total: 454, subtotal: 454 });
    const headers = headsOnly([s1, s2, r1, p1, imported]);
    const mirror = [s1, s2, r1, p1]; // المستورد مش في المرآة
    const rows = withLinesFromHeaders(headers, mirror, null);
    expect(rows.some((r) => r.id === "imp-1")).toBe(true);
    const report = buildReport(rows, [], [], "all");
    const oldReport = buildReport(mirror, [], [], "all");
    expect(report.sales).toBe(oldReport.sales + 454);
    expect(report.count).toBe(oldReport.count + 1);
  });

  it("فاتورة اتشالت من السيرفر: ما تفضلش في التقرير بعد ما اختفت من الفواتير", () => {
    const gone = inv({ id: "gone", invoice_type: "credit_sale", total: 900, subtotal: 900 });
    const headers = headsOnly([s1, s2]); // السيرفر/الجهاز مابقاش فيه
    const staleMirror = [s1, s2, gone]; // المرآة لسه فيها القديم
    const rows = withLinesFromHeaders(headers, staleMirror, null);
    expect(rows.some((r) => r.id === "gone")).toBe(false);
    expect(buildReport(rows, [], [], "all").sales).toBe(3150);
  });

  it("فترة أقدم من النافذة: الرؤوس بتتحكم زي الأول، مفيش صف برّه الفترة", () => {
    const old = inv({ id: "old", invoice_type: "credit_sale", total: 700, created_at: "2025-01-05T10:00:00Z" });
    const rows = withLinesFromHeaders(headsOnly([old, s1]), [], "2026-11-30T00:00:00Z");
    expect(rows.map((r) => r.id)).toEqual(["s1"]);
    expect(rows[0]!.invoice_items).toEqual([]); // فاتورة بلا بنود بتفضل، زي مسار السيرفر
  });
});

describe("المرتجع مش بيدخل «بيع» مرتين", () => {
  it("بيع ٣٬١٥٠ · مرتجعات ١٠٠ · صافي ٣٬٠٥٠ — في الرئيسية والتقرير", () => {
    const rows = [s1, s2, r1];
    const home = salesBreakdown(rows, () => true);
    const report = buildReport(rows, [], [], "all");
    expect(home).toMatchObject({ sales: 3150, returns: 100, net: 3050 });
    expect(report.sales).toBe(3150);
    expect(report.returns).toBe(100);
    expect(report.sales - report.returns).toBe(3050);
  });
});
