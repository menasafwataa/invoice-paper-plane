import { stockSign } from "./accounting";
import { formatQty } from "./format";
import type { Invoice, Product } from "./types";

/**
 * «فحص الأرصدة»: قراءة بس، على بيانات الجهاز بالكامل، من غير نت.
 *
 * مينا (١٧ ديسمبر ٢٠٢٦): «ترجع كل الفواتير وتريح حركه الأصناف عشان لو في حاجة غلط تانية غير
 * الاستربس تتظبط». الشاشة بتعرض مشاكل مصنّفة، وكل رقم بيقول وحدته، ومفيش أي إصلاح تلقائي ولا كتابة.
 */
export type AuditKind =
  | "stock-mismatch"
  | "negative-stock"
  | "no-movements"
  | "invoice-no-lines"
  | "invoice-total-mismatch"
  | "duplicate-suspect"
  | "zero-line";

export const AUDIT_LABELS: Record<AuditKind, string> = {
  "stock-mismatch": "رصيد ≠ مجموع الحركات",
  "negative-stock": "رصيد بالسالب",
  "no-movements": "رصيد بلا أي حركة",
  "invoice-no-lines": "فاتورة من غير بنود",
  "invoice-total-mismatch": "إجمالي الفاتورة ≠ مجموع بنودها",
  "duplicate-suspect": "فواتير مشتبهة",
  "zero-line": "بند بكمية أو سعر صفر",
};

export interface AuditIssue {
  kind: AuditKind;
  title: string;
  detail: string;
  productId?: string;
  invoiceId?: string;
}

export interface AuditLogRow {
  product_id: string;
  qty_before: number;
  qty_after: number;
  kind?: string | null;
  created_at?: string | null;
}

export interface AuditInput {
  products: Product[];
  invoices: Invoice[];
  /** سجل حركات المخزون (جرد/تعديل يدوي) — بيدخل في «مجموع الحركات» مع الفواتير. */
  log?: AuditLogRow[];
}

/** رصيد افتتاحي: كمية موجودة في الصنف قبل/بره حركات الفواتير والسجل. */
export interface OpeningRow {
  productId: string;
  name: string;
  unit: string;
  qty: number;
  /** تاريخ الحركة الافتتاحية (من السجل)، أو null لو مش مسجّل. */
  at: string | null;
  /** الأثر المالي لو سعر الشراء معروف، وإلا الكمية. */
  impact: number;
  /** الافتتاحي تاريخه بعد أول فاتورة على الصنف. */
  afterFirstInvoice: boolean;
  /** الصنف مالوش أي حركة تانية خالص. */
  noOtherMovements: boolean;
}

export interface AuditResult {
  counts: { products: number; invoices: number };
  issues: AuditIssue[];
  byKind: Record<AuditKind, number>;
  openings: OpeningRow[];
  openingTotals: { count: number; qty: number };
  summary: string;
  text: string;
}

const r3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const signed = (n: number, unit: string) => `${n < 0 ? "\u2212" : ""}${formatQty(Math.abs(n))} ${unit}`;
const dayOf = (iso: string) => String(iso ?? "").slice(0, 10);

/** الأثر الصافي لكل صنف من الفواتير، بالوحدة الأساسية (نفس قاعدة `invoiceStockMovements`). */
function movementsByProduct(invoices: Invoice[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const inv of invoices) {
    if (inv.stock_applied === false) continue;
    const sign = stockSign(inv.invoice_type);
    if (!sign) continue;
    for (const it of inv.invoice_items ?? []) {
      const id = it.product_id;
      if (!id) continue;
      const effect = sign * (Number(it.qty) || 0) * (Number(it.unit_factor) || 1);
      out.set(id, r3((out.get(id) ?? 0) + effect));
    }
  }
  return out;
}

export function auditBooks({ products, invoices, log = [] }: AuditInput): AuditResult {
  const issues: AuditIssue[] = [];
  const moved = movementsByProduct(invoices);
  const logged = new Map<string, number>();
  for (const row of log) {
    if (!row?.product_id) continue;
    logged.set(row.product_id, r3((logged.get(row.product_id) ?? 0) + (Number(row.qty_after) || 0) - (Number(row.qty_before) || 0)));
  }
  const lineCount = new Map<string, number>();
  for (const inv of invoices) for (const it of inv.invoice_items ?? []) if (it.product_id) lineCount.set(it.product_id, (lineCount.get(it.product_id) ?? 0) + 1);

  for (const p of products) {
    const qty = r3(Number(p.qty) || 0);
    const invSum = r3(moved.get(p.id) ?? 0);
    const logSum = r3(logged.get(p.id) ?? 0);
    const sum = r3(invSum + logSum);
    const hasLines = (lineCount.get(p.id) ?? 0) > 0;
    if (qty < 0) {
      issues.push({
        kind: "negative-stock",
        title: p.name,
        detail: `الرصيد ${signed(qty, p.unit)} — اتباع أكتر من الموجود.`,
        productId: p.id,
      });
    }
    if (!hasLines && qty !== 0) {
      issues.push({
        kind: "no-movements",
        title: p.name,
        detail: `الرصيد ${signed(qty, p.unit)} ومفيش أي فاتورة مسجّلة عليه — غالباً رصيد افتتاحي أو استيراد.`,
        productId: p.id,
      });
      continue;
    }
    if (hasLines && Math.abs(r3(qty - sum)) > 0.0005) {
      issues.push({
        kind: "stock-mismatch",
        title: p.name,
        detail:
          `الرصيد ${signed(qty, p.unit)} · مجموع الحركات ${signed(sum, p.unit)} ` +
          `(فواتير ${signed(invSum, p.unit)}${logSum ? ` + سجل ${signed(logSum, p.unit)}` : ""}) · ` +
          `الفرق ${signed(r3(qty - sum), p.unit)} — الفرق ممكن يكون رصيد افتتاحي أو حركة مش مسجّلة.`,
        productId: p.id,
      });
    }
  }

  const dupKey = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    const lines = inv.invoice_items ?? [];
    if (lines.length === 0) {
      issues.push({
        kind: "invoice-no-lines",
        title: `فاتورة ${inv.number ?? inv.id}`,
        detail: `إجماليها ${formatQty(Number(inv.total) || 0)} ومفيش بنود — غالباً فاتورة مستوردة أو بند اتمسح.`,
        invoiceId: inv.id,
      });
    }
    const linesTotal = r3(lines.reduce((s, it) => s + (Number(it.total) || 0), 0));
    const expected = r3(linesTotal + (Number(inv.extra_total) || 0) - (Number(inv.discount) || 0));
    if (lines.length > 0 && Math.abs(r3((Number(inv.total) || 0) - expected)) > 0.01) {
      issues.push({
        kind: "invoice-total-mismatch",
        title: `فاتورة ${inv.number ?? inv.id}`,
        detail: `الإجمالي ${formatQty(Number(inv.total) || 0)} · مجموع البنود ${formatQty(expected)} · الفرق ${formatQty(r3((Number(inv.total) || 0) - expected))}.`,
        invoiceId: inv.id,
      });
    }
    for (const it of lines) {
      if (it.promo_kind === "bonus") continue; // بند هدية سعره صفر بطبيعته
      const qty = Number(it.qty) || 0;
      const price = Number(it.price) || 0;
      if (qty === 0 || price === 0) {
        issues.push({
          kind: "zero-line",
          title: `فاتورة ${inv.number ?? inv.id} — ${it.product_name ?? ""}`,
          detail: `بند بكمية ${formatQty(qty)} ${it.unit ?? ""} وسعر ${formatQty(price)}.`,
          invoiceId: inv.id,
          ...(it.product_id ? { productId: it.product_id } : {}),
        });
      }
    }
    // المفتاح: نفس الطرف + نفس النوع + نفس الإجمالي + **نفس الكميات** — **من غير اليوم**.
    // الفاتورتين اللي مينا واقف عندهما (نفس المورد، ١٠ قطع، ١٥٨٠) بتاريخ ١٠/١٢ و١٥/١٢، فشرط
    // «نفس اليوم» كان هيفوّتهم. اليوم بيدخل في الوصف (فرق الأيام) مش في المفتاح.
    const qtySig = lines
      .map((it) => r3((Number(it.qty) || 0) * (Number(it.unit_factor) || 1)))
      .sort((a, b) => a - b)
      .join(",");
    const key = `${(inv.party_name ?? "").trim()}|${inv.invoice_type}|${r3(Number(inv.total) || 0)}|${qtySig}`;
    const list = dupKey.get(key);
    if (list) list.push(inv);
    else dupKey.set(key, [inv]);
  }
  for (const [, list] of dupKey) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    const first = sorted[0]!;
    for (const inv of sorted) {
      const others = sorted.filter((x) => x.id !== inv.id);
      const sameDay = others.filter((x) => dayOf(x.created_at) === dayOf(inv.created_at));
      const near = sameDay.length > 0 ? sameDay : others;
      const gapDays = near.map((x) => Math.round(Math.abs(new Date(inv.created_at).getTime() - new Date(x.created_at).getTime()) / 86_400_000));
      const names = near.map((x) => x.number ?? x.id).join("، ");
      const when =
        sameDay.length > 0
          ? `في نفس اليوم (${dayOf(inv.created_at)})`
          : `في ${near.length === 1 ? "يوم مختلف" : "أيام مختلفة"} (${dayOf(inv.created_at)} ↔ ${near.map((x) => dayOf(x.created_at)).join("، ")} — فرق ${Math.min(...gapDays)} يوم)`;
      issues.push({
        kind: "duplicate-suspect",
        title: `فاتورة ${inv.number ?? inv.id}`,
        detail:
          `${sameDay.length > 0 ? "مشتبهة" : "للمراجعة (مش نفس اليوم)"}: نفس الطرف (${first.party_name ?? "—"}) ونفس النوع (${inv.invoice_type}) ` +
          `ونفس الإجمالي (${formatQty(Number(inv.total) || 0)}) ونفس الكميات (${(inv.invoice_items ?? []).map((it) => formatQty(Number(it.qty) || 0)).join("، ")}) ` +
          `${when} مع ${names} — للمراجعة، مش حكم بالتكرار.`,
        invoiceId: inv.id,
      });
    }
  }

  // الأرصدة الافتتاحية: من سطر «opening» في السجل لو موجود، وإلا الباقي اللي الفواتير والسجل
  // ما بيفسّروهوش (الرصيد − صافي الحركات). ده بيغطي خانة «الكمية» في شاشة الصنف واستيراد Excel.
  const openings: OpeningRow[] = [];
  for (const p of products) {
    const myLog = log.filter((r) => r?.product_id === p.id);
    const openingRows = myLog.filter((r) => r.kind === "opening");
    const otherLog = myLog.filter((r) => r.kind !== "opening");
    const qty = r3(Number(p.qty) || 0);
    let openingQty: number;
    let at: string | null = null;
    if (openingRows.length > 0) {
      const last = openingRows[openingRows.length - 1]!;
      openingQty = r3(Number(last.qty_after) || 0);
      at = last.created_at ?? null;
    } else {
      openingQty = r3(qty - (r3(moved.get(p.id) ?? 0) + r3(otherLog.reduce((t, r) => t + (Number(r.qty_after) || 0) - (Number(r.qty_before) || 0), 0))));
    }
    if (Math.abs(openingQty) < 0.0005) continue;
    const invDates = invoices
      .filter((inv) => (inv.invoice_items ?? []).some((it) => it.product_id === p.id))
      .map((inv) => inv.created_at)
      .sort();
    const firstInvoiceAt = invDates[0] ?? null;
    const cost = Number(p.cost_price) || 0;
    openings.push({
      productId: p.id,
      name: p.name,
      unit: p.unit,
      qty: openingQty,
      at,
      impact: r3(cost > 0 ? openingQty * cost : openingQty),
      afterFirstInvoice: !!at && !!firstInvoiceAt && at > firstInvoiceAt,
      noOtherMovements: invDates.length === 0 && otherLog.length === 0,
    });
  }
  openings.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  const openingTotals = { count: openings.length, qty: r3(openings.reduce((t, o) => t + o.qty, 0)) };

  const byKind = Object.fromEntries(Object.keys(AUDIT_LABELS).map((k) => [k, 0])) as Record<AuditKind, number>;
  for (const i of issues) byKind[i.kind] += 1;

  const summary =
    `${products.length} صنف · ${invoices.length} فاتورة · ` +
    (issues.length === 0 ? "مفيش مشاكل" : `${issues.length} ملاحظة`) +
    " — " +
    Object.entries(byKind)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${AUDIT_LABELS[k as AuditKind]}: ${n}`)
      .join(" · ");

  const openingText =
    openingTotals.count === 0
      ? ""
      : `\n== الأرصدة الافتتاحية (${openingTotals.count}) — مجموع الكميات ${formatQty(openingTotals.qty)}\n` +
        openings
          .map(
            (o) =>
              `- ${o.name}: ${formatQty(o.qty)} ${o.unit}${o.at ? ` (${o.at.slice(0, 10)})` : " (مش مسجّل التاريخ)"}` +
              `${o.afterFirstInvoice ? " — تاريخه بعد أول فاتورة" : ""}${o.noOtherMovements ? " — مالوش أي حركة تانية" : ""}`,
          )
          .join("\n");

  const text =
    `فحص الأرصدة\n${summary}\n` +
    Object.entries(byKind)
      .filter(([, n]) => n > 0)
      .map(([k]) => {
        const rows = issues.filter((i) => i.kind === k);
        return `\n== ${AUDIT_LABELS[k as AuditKind]} (${rows.length})\n` + rows.map((r) => `- ${r.title}: ${r.detail}`).join("\n");
      })
      .join("\n") +
    openingText;

  return { counts: { products: products.length, invoices: invoices.length }, issues, byKind, openings, openingTotals, summary, text };
}
