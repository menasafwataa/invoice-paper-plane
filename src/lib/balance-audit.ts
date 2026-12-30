import { arabicCount } from "@/lib/format";
import { cairoDay } from "./cairo-time";
import { stockSign } from "./accounting";
import { formatQty } from "./format";
import { totalMismatchIssues } from "./invoice-total-check";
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
  | "invoice-no-number"
  | "invoice-total-mismatch"
  | "duplicate-suspect"
  | "zero-line"
  | "cash-with-remaining"
  | "paid-recorded-zero";

export const AUDIT_LABELS: Record<AuditKind, string> = {
  "stock-mismatch": "رصيد ≠ مجموع الحركات",
  "negative-stock": "رصيد بالسالب",
  "no-movements": "رصيد بلا أي حركة",
  "invoice-no-lines": "فاتورة من غير بنود",
  "invoice-no-number": "فاتورة بلا رقم",
  "invoice-total-mismatch": "إجمالي الفاتورة ≠ مجموع بنودها",
  "duplicate-suspect": "فواتير مشتبهة",
  "zero-line": "بند بكمية أو سعر صفر",
  /**
   * **نقدي بباقي** (٢٨ ديسمبر ٢٠٢٦): فاتورة نوعها نقدي والمدفوع أقل من الإجمالي. القاعدة إن النقدي
   * مدفوع بالكامل — واللي باقي عليه آجل، لازم يتسجل آجل. السطر ده بيكشف أي فاتورة اتخزنت غلط
   * (نسخ من فاتورة آجلة، أو حفظ قبل ما المدفوع يتقفل).
   */
  "cash-with-remaining": "فاتورة نقدي بباقي عليها",
  /**
   * **مدفوع مسجّل وصفر** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس): الفاتورة عليها `payment_recorded = true`
   * و`paid_amount = 0`. القراءة بتاخد الصفر على إنه «مادفعش» (مش «مش مسجّل»)، فالفاتورة بتزيد رصيد
   * طرفها بالكامل. ده اللي حصل لـ٨ فواتير (٣٣٬٣٨٧) بعد تعديلات.
   */
  "paid-recorded-zero": "مدفوع مسجّل وصفر",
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

/**
 * **الجرد اللي لسه في الطابور بيتحسب كحركة في الفحص** (٢١ ديسمبر ٢٠٢٦): الاعتماد بيكتب الرقم في
 * قايمة الأصناف ويسيب حركة `stock_count` في الطابور. من غير السطور دي، «فحص الأرصدة» بيعدّ كل صنف
 * اتجرد «رصيده ≠ مجموع حركاته» — الفحص نفسه بيقول رقم غلط، واللي بيقراه بيشك في البرنامج.
 */
export function countWritesAsLog(writes: ReadonlyArray<{ op?: string; args?: unknown }>): AuditLogRow[] {
  const out: AuditLogRow[] = [];
  for (const w of writes ?? []) {
    if (w?.op !== "stock_count") continue;
    const args = (w.args ?? {}) as { id?: string | null; qty?: number; base?: number };
    const id = args.id;
    if (!id) continue;
    out.push({
      product_id: id,
      qty_before: Number(args.base ?? 0) || 0,
      qty_after: Number(args.qty ?? 0) || 0,
      kind: "count",
    });
  }
  return out;
}

export interface AuditInput {
  products: Product[];
  invoices: Invoice[];
  /** سجل حركات المخزون (جرد/تعديل يدوي) — بيدخل في «مجموع الحركات» مع الفواتير. */
  log?: AuditLogRow[];
  /**
   * سطور سجل النشاط — منها بلاغات «إجمالي الفاتورة اختلف بعد الحفظ» (٢٨ ديسمبر ٢٠٢٦).
   * الفاتورة بتتحفظ برقم القاعدة، والسطر ده بيقول إن الرقم اللي اتبعت كان مختلف.
   */
  notes?: ReadonlyArray<{ id?: number | string; note?: string | null; created_at?: string | null; entity_label?: string | null }>;
  /** التكلفة من مصدر الشاشة (`shownPurchaseCost`) بدل `cost_price` الخام — اختياري. */
  costOf?: (p: Product) => number;
}

/**
 * إيه اللي على الجهاز فعلًا من اللي الفحص محتاجه.
 *
 * القايمة ممكن تكون مش منزّلة، وساعتها الفحص ما يقدرش يحكم على اللي بيعتمد عليها. من غير العلم ده
 * كان بيعتبر «مش على الجهاز» = «مفيش»: كل فاتورة «من غير بنود»، وكل صنف «مفيش عليه حركة» — عشرات
 * إنذارات كدب على فلوس ومخزون سليم.
 */
export interface AuditCoverage {
  /** بنود الفواتير. */
  lines: boolean;
  /** الأصناف نفسها. */
  products: boolean;
  /** سجل حركات المخزون. */
  log: boolean;
}

const FULL_COVERAGE: AuditCoverage = { lines: true, products: true, log: true };

/**
 * هل البنود نفسها مش على الجهاز؟
 *
 * «مفيش بنود لفاتورة» ملاحظة حقيقية، لكن لما **كل** الفواتير على الجهاز بلا بنود (وفيه أكتر من
 * فاتورة) ده مش احتمال — ده معناه إن قايمة البنود ما نزلتش. قبل كده الفحص كان بيطلّع «فاتورة من غير
 * بنود» على كل فاتورة و«رصيد بلا أي حركة» على كل صنف، على مخزون سليم.
 */
export function linesLookMissing(invoices: Invoice[]): boolean {
  if (invoices.length < 2) return false;
  return invoices.every((inv) => (inv.invoice_items ?? []).length === 0);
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
  /** الفحص شاف كل حاجة محتاجها، ولا فيه جزء ما افحصش؟ */
  complete: boolean;
  /** الفحوصات اللي ما اتعملتش لأن اللي بتحتاجه مش على الجهاز. */
  skipped: AuditKind[];
}

const r3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const signed = (n: number, unit: string) => `${n < 0 ? "\u2212" : ""}${formatQty(Math.abs(n))} ${unit}`;
// **يوم المستند بتوقيت القاهرة** (مراجعة الأداء، ١٩ ديسمبر ٢٠٢٦): كان `slice(0,10)` على الـISO،
// يعني **UTC**. بيعة ٢٣:٣٠ يوم ١٨ (القاهرة) بتبقى ٢١:٣٠Z — نفس اليوم، لكن بيعة ٠٠:٣٠ يوم ١٩
// بتبقى ٢٢:٣٠Z يوم ١٨ ⇒ الحركة تتقارن مع يوم غلط في «مطابقة الأرصدة». القاعدة واحدة في البرنامج:
// `cairoDay`، زي التقارير وزي `home_summary` في القاعدة.
const dayOf = (iso: string) => cairoDay(iso);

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

export function auditBooks({ products, invoices, log = [], notes = [], costOf }: AuditInput, coverage: AuditCoverage = FULL_COVERAGE): AuditResult {
  // كل فحص بيقول محتاج إيه: بنود؟ أصناف؟ سجل؟ اللي محتاجه مش موجود ما بيتعملش، وبيتقال إنه ما اتعملش.
  const can = (kind: AuditKind, needs: { lines?: boolean; products?: boolean; log?: boolean }): boolean => {
    if (needs.products && !coverage.products) return false;
    if (needs.lines && !coverage.lines) return false;
    if (needs.log && !coverage.log) return false;
    return true;
  };
  const issues: AuditIssue[] = [];
  const moved = movementsByProduct(invoices);
  const logged = new Map<string, number>();
  for (const row of log) {
    if (!row?.product_id) continue;
    logged.set(row.product_id, r3((logged.get(row.product_id) ?? 0) + (Number(row.qty_after) || 0) - (Number(row.qty_before) || 0)));
  }
  const lineCount = new Map<string, number>();
  for (const inv of invoices) for (const it of inv.invoice_items ?? []) if (it.product_id) lineCount.set(it.product_id, (lineCount.get(it.product_id) ?? 0) + 1);

  /**
   * **فحص «نقدي بباقي»** — مابيحتاجش بنود ولا أصناف: النوع والمدفوع والإجمالي موجودين في رأس الفاتورة.
   * بيتعمل حتى لو باقي الفحوصات مش قادرة تشتغل.
   */
  for (const inv of invoices) {
    if (inv?.invoice_type !== "cash_sale") continue;
    const total = Number(inv.total) || 0;
    const paid = Number(inv.paid_amount) || 0;
    const remaining = Math.round((total - paid) * 100) / 100;
    if (remaining <= 0.004) continue;
    issues.push({
      kind: "cash-with-remaining",
      title: inv.number ? `فاتورة ${inv.number}` : "فاتورة نقدي",
      detail: `نوعها نقدي والباقي عليها ${remaining} — النقدي لازم يكون مدفوع بالكامل، والباقي آجل.`,
      invoiceId: inv.id,
    });
  }

  /**
   * **مدفوع مسجّل وصفر** — من الرأس بس، زيه زي «نقدي بباقي»: مابيحتاجش بنود.
   */
  for (const inv of invoices) {
    if (inv?.payment_recorded !== true) continue;
    if (Math.round((Number(inv.paid_amount) || 0) * 100) / 100 !== 0) continue;
    const type = String(inv.invoice_type ?? "");
    if (type !== "cash_sale" && type !== "credit_sale" && type !== "purchase") continue;
    issues.push({
      kind: "paid-recorded-zero",
      title: inv.number ? `فاتورة ${inv.number}` : "فاتورة",
      detail: `مدفوعها مسجّل صفر وإجماليها ${formatQty(Number(inv.total) || 0)} — القراءة بتاخد الصفر على إنه «مادفعش»، فالفاتورة بتزيد رصيد طرفها بالكامل.`,
      invoiceId: inv.id,
    });
  }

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
    if (!hasLines && qty !== 0 && can("no-movements", { products: true, lines: true })) {
      issues.push({
        kind: "no-movements",
        title: p.name,
        detail: `الرصيد ${signed(qty, p.unit)} ومفيش أي فاتورة مسجّلة عليه — غالباً رصيد افتتاحي أو استيراد.`,
        productId: p.id,
      });
      // **مفيش `continue` هنا** (٢٢ ديسمبر ٢٠٢٦): كان بيقفز فوق مطابقة «الرصيد ≠ الحركات»، فأي صنف
      // برصيد افتتاحي أو جردة بس كان بياخد ملاحظة «مفيش فاتورة» وفرقه الحقيقي ما بيتكشفش أبدًا.
    }
    if (hasLines && Math.abs(r3(qty - sum)) > 0.0005 && can("stock-mismatch", { products: true, lines: true, log: true })) {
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
  // كل فحوصات الفواتير بتحتاج بنودها. من غيرها «فاتورة من غير بنود» بتتحسب على كل فاتورة على الجهاز.
  const invoiceChecks = can("invoice-no-lines", { lines: true });
  for (const inv of invoiceChecks ? invoices : []) {
    /**
     * **فاتورة بلا رقم** (٢٨ ديسمبر ٢٠٢٨): ٢٢ فاتورة في نسخة مينا بلا `number`، والكارت بيطبع
     * « — اسم العميل» بشرطة فاضية — مستند بيخرج لعميل بلا رقم. الفحص ده بيقولها على الشاشة بدل ما
     * تطبع كده في السكوت. مفيش أي تعديل على الصف: الرقم يتكتب بقرار مينا، مش من هنا.
     */
    if (!String(inv.number ?? "").trim()) {
      issues.push({
        kind: "invoice-no-number",
        title: `فاتورة ${inv.id.slice(0, 8)} — ${inv.party_name ?? ""}`,
        detail: `إجماليها ${formatQty(Number(inv.total) || 0)} واتسجلت بلا رقم — الكارت هيطبع شرطة فاضية مكان الرقم.`,
        invoiceId: inv.id,
      });
    }
    const lines = inv.invoice_items ?? [];
    if (lines.length === 0) {
      issues.push({
        kind: "invoice-no-lines",
        title: `فاتورة ${inv.number ?? inv.id}`,
        /**
         * **«البنود مش على الجهاز»، مش «بند اتمسح»** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد): الصياغة القديمة
         * كانت بتقول للمستخدم إن حد مسح بنود فاتورته — وده اتهام مش حقيقة. اللي بنعرفه إن نسخة
         * البنود مش موجودة على الجهاز، وده اللي بنقوله.
         */
        detail: `إجماليها ${formatQty(Number(inv.total) || 0)} وبنودها مش موجودة على الجهاز — نزّل البنود أو استرجعها من نسخة احتياطية، وبعدها افحص تاني.`,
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
    /**
     * **اليوم جزء من مفتاح التكرار** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد بعد القياس على نسخة مينا):
     * من غير اليوم كانت ٢٧١–٣٠٣ مجموعة «مشتبهة»، وأغلبها نفس العميل ونفس المبلغ في **أيام مختلفة**
     * (بيع متكرر عادي). باليوم: ١٢–١٤ مجموعة بس. والحالتين الحقيقيتين اللي مينا واقف عندهما
     * (كرتونة ٥٬٥٩٣٫٦٢ في ١٩/١٢ · اسلام ٩٠٠ في ١٦/١٢) **نفس اليوم** فبيفضلوا ظاهرين.
     */
    const key = `${(inv.party_name ?? "").trim()}|${inv.invoice_type}|${r3(Number(inv.total) || 0)}|${qtySig}|${dayOf(inv.created_at)}`;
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
      /**
       * **واحدة برقم وواحدة بلا رقم** (٢٨ ديسمبر ٢٠٢٦): في نسخة مينا اتنين كده بالظبط (١٩/١٢ و١٦/١٢).
       * ده مش حكم بالتكرار — سؤال بيتعرض على مينا: نفس الطرف ونفس المبلغ ونفس اليوم، واحدة منهم
       * اتسجلت بلا رقم. القرار قراره، والفحص بس بيوريه.
       */
      const hasNumber = (x: { number?: string | null }) => !!String(x.number ?? "").trim();
      const mixedNumbering = list.some(hasNumber) && list.some((x) => !hasNumber(x));
      issues.push({
        kind: "duplicate-suspect",
        title: `فاتورة ${inv.number ?? inv.id}`,
        detail:
          `${sameDay.length > 0 ? "مشتبهة" : "للمراجعة (مش نفس اليوم)"}: نفس الطرف (${first.party_name ?? "—"}) ونفس النوع (${inv.invoice_type}) ` +
          `ونفس الإجمالي (${formatQty(Number(inv.total) || 0)}) ونفس الكميات (${(inv.invoice_items ?? []).map((it) => formatQty(Number(it.qty) || 0)).join("، ")}) ` +
          `${when} مع ${names}` +
          `${mixedNumbering ? " — واحدة منهم برقم وواحدة بلا رقم" : ""} — للمراجعة، مش حكم بالتكرار.`,
        invoiceId: inv.id,
      });
    }
  }

  // الأرصدة الافتتاحية: من سطر «opening» في السجل لو موجود، وإلا الباقي اللي الفواتير والسجل
  // ما بيفسّروهوش (الرصيد − صافي الحركات). ده بيغطي خانة «الكمية» في شاشة الصنف واستيراد Excel.
  const openings: OpeningRow[] = [];
  const canOpen = coverage.products && coverage.lines;
  for (const p of canOpen ? products : []) {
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
    const cost = costOf ? costOf(p) : Number(p.cost_price) || 0;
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

  const NEEDS: Record<AuditKind, { lines?: boolean; products?: boolean; log?: boolean }> = {
    "negative-stock": { products: true },
    "no-movements": { products: true, lines: true },
    "stock-mismatch": { products: true, lines: true, log: true },
    "invoice-no-lines": { lines: true },
    "invoice-total-mismatch": { lines: true },
    "duplicate-suspect": { lines: true },
    "zero-line": { lines: true },
    // رأس الفاتورة كفاية — مابيحتاجش بنود ولا أصناف، فبيتعمل حتى لو الباقي ما قدرش.
    "cash-with-remaining": {},
    "paid-recorded-zero": {},
    // رقم الفاتورة من الرأس برضه.
    "invoice-no-number": {},
  };
  const skippedKinds = (Object.keys(NEEDS) as AuditKind[]).filter((kind) => !can(kind, NEEDS[kind]));

  const byKind = Object.fromEntries(Object.keys(AUDIT_LABELS).map((k) => [k, 0])) as Record<AuditKind, number>;
  // بلاغات الإجمالي اللي جت من الحفظ (السيرفر حفظ رقم غير اللي اتبعت) — خبر، مش تغيير في رقم.
  for (const issue of totalMismatchIssues(notes)) issues.push(issue as AuditIssue);
  for (const i of issues) byKind[i.kind] += 1;

  const summary =
    `${arabicCount(products.length, "صنف", "صنفين", "أصناف")} · ${arabicCount(invoices.length, "فاتورة", "فاتورتين", "فواتير")} · ` +
    (issues.length > 0
      ? arabicCount(issues.length, "ملاحظة", "ملاحظتين", "ملاحظات")
      : skippedKinds.length > 0
        ? "الفحص لسه ما كملش — جرّب تاني"
        : "مفيش مشاكل") +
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

  return {
    counts: { products: products.length, invoices: invoices.length },
    issues,
    byKind,
    openings,
    openingTotals,
    summary,
    text,
    complete: skippedKinds.length === 0,
    skipped: skippedKinds,
  };
}
