import { buildReport, documentProfit, inRange, lineHasCost, lineProfit, type RangeWindow, type ReportRange } from "@/lib/accounting";
import { formatMoney, invoiceNo, round2 } from "@/lib/format";
import type { Invoice, Product } from "@/lib/types";
import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";

/** One item in the profit ranking: what the «المنتج الأكثر ربحاً» card shows first. */
export interface RankedItem {
  /** The name written on the sale lines, which is the key the card's winner comes from. */
  name: string;
  /** The item behind the name, so the row can open its card. */
  productId: string | null;
  profit: number;
  /** Units sold net of returns, so a row says how much it moved as well as what it made. */
  units: number;
  /** How many sale lines fed this row. */
  lines: number;
  /** What the row sold for, net of returns — the base of the margin. */
  sales?: number;
  /** هامش الربح كنسبة من المبيعات، أو null لو مفيش مبيعات (يطلع «مش معروف» مش ٠٪). */
  margin?: number | null;
  /** بند من غير تكلفة مسجلة: بيظهر في الترتيب متوسّم، وربحه مش داخل في رقم الربح. */
  uncosted?: boolean;
  /** اللي اتباع بالبند ده من غير تكلفة (بيتقال في الوسم). */
  uncostedSales?: number;
}

/** هامش الربح: نسبة من المبيعات، و`null` لما المبيعات صفر — الصفر هنا مش نسبة. */
export function marginPct(profit: number, sales: number): number | null {
  const base = Math.abs(Number(sales) || 0);
  if (base < 0.005) return null;
  return ((Number(profit) || 0) / base) * 100;
}

/** عميل في ترتيب الأرباح: كسبنا منه كام، وباع لنا كام، وبأي هامش. */
export interface RankedCustomer {
  name: string;
  partyId: string | null;
  sales: number;
  profit: number;
  margin: number | null;
  /** عدد الفواتير اللي دخلت في الرقم. */
  invoices: number;
}

export interface CustomerRanking {
  customers: RankedCustomer[];
  skippedLines: number;
  skippedSales: number;
}

/** One invoice in the profit ranking: what the «الفاتورة الأكثر ربحاً» card shows first. */
export interface RankedInvoice {
  id: string;
  number: string | null;
  party: string;
  label: string;
  profit: number;
  /** Local day of the sale, so the list can say when it happened. */
  day: string;
}

export interface ProfitRanking {
  items: RankedItem[];
  invoices: RankedInvoice[];
  /**
   * Sale lines left out of the ranking because no cost was recorded for them, and what they sold
   * for. The list says so instead of quietly being short: an item missing from «الأعلى ربحاً» looks
   * like an item that made nothing.
   */
  skippedLines: number;
  skippedSales: number;
  /** رقم الربح اللي بيتعرض: من `buildReport` نفسه، مش حساب تاني. */
  totalProfit: number;
  /**
   * **فواتير الفترة اللي مالهاش بنود** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة: ٢١٠ فاتورة على جهاز مينا).
   * الفاتورة بلا بنود مالهاش سطر في ترتيب الأصناف ولا تكلفة، فكانت بتختفي من الترتيب في السكوت
   * والرقم يطلع أقل من الحقيقة. العدد ده بيتقال على الشاشة، مش بيتحسب صفر.
   */
  withoutLines: number;
  /**
   * **بنود اتباعت تحت التكلفة** (٢٨ ديسمبر ٢٠٢٦): العدد والفرق بالسالب. الربح السالب ليه سبب مكتوب،
   * مش رقم أحمر على الشاشة بلا تفسير.
   */
  belowCostLines: number;
  belowCostValue: number;
}

/**
 * The profit ranking behind the two cards on the reports screen.
 *
 * One function, so the card and the list it opens can never disagree: the same window
 * (`inRange` on the picked period), the same line math (`lineProfit`), and the same rule
 * that a line with no cost recorded is left out rather than counted as pure profit.
 * Returns sorted, highest profit first; the card simply takes the first row.
 */
/**
 * What the list says when it has no rows.
 *
 * «لا مبيعات» was wrong whenever the sales existed but none of their lines carried a cost: the
 * screen said nothing had been sold while the invoices screen showed the sale. It now says which
 * of the two it is, and keeps the number of sales on screen either way.
 */
export function emptyRankText(rank: ProfitRanking, which: "item" | "invoice"): string {
  if (rank.skippedLines === 0) return t("لا مبيعات");
  const what = which === "item" ? t("صنف") : t("فاتورة");
  return t("مفيش {what} بتكلفة مسجّلة يتحسب — {n} بند (مبيع بـ{sales}) مستثنى. سجّل سعر الشراء عشان يظهر.", {
    what,
    n: String(rank.skippedLines),
    sales: formatMoney(rank.skippedSales),
  });
}

function computeRanking(
  invoices: Invoice[],
  products: Product[],
  range: ReportRange,
  win: RangeWindow | null,
  now = new Date(),
  /**
   * **التكلفة من مصدر الشاشة** (٣٠ ديسمبر ٢٠٢٦): باراميتر اختياري، والافتراضي زي دلوقتي بالحرف.
   * الشاشة اللي بتمرّره بتقرا `shownPurchaseCost` (آخر سعر شراء لو كارت الصنف صفر)، فمفيش رقم
   * بيتغيّر لحد ما الشاشة تختار. ٢٨٢ صنف عند مينا كارتهم صفر وسعرهم في فواتير الشراء.
   */
  costOf?: (p: Product) => number,
): ProfitRanking {
  const costMap = new Map<string, number>();
  for (const p of products) costMap.set(p.id, costOf ? costOf(p) : Number(p.cost_price) || 0);

  const byItem = new Map<string, RankedItem>();
  const byInvoice = new Map<string, RankedInvoice>();
  let skippedLines = 0;
  let skippedSales = 0;
  /**
   * **بند اتباع تحت التكلفة بيتقال** (٢٨ ديسمبر ٢٠٢٦، مراجعة البوابة: ٢٠٣ بند من ٤٠٬٢٧٤ بتكلفة
   * ١١٤٬٨٦٨٫٧١ ومبيعات ٦٨٬٩٠٦٫٦٢ — ٤٥٬٩٦٢٫٠٩ تحت التكلفة). البيع تحت التكلفة مش عيب في حد ذاته
   * (تصفية بضاعة)، بس الربح السالب لازم يبان **سببه** بدل ما يطلع رقم أحمر بلا تفسير.
   */
  let belowCostLines = 0;
  let belowCostValue = 0;

  // The period's own documents, so a return can find the sale it came from even when that sale is
  // inside the window but the return is the one being read first.
  const byId = new Map(invoices.map((i) => [i.id, i]));

  for (const inv of invoices) {
    // The window, not only its start: the query fetches from the first day on, so everything
    // after the period would otherwise be counted in the winner.
    if (!inRange(inv.created_at, range, now, win)) continue;
    const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
    if (!sign) continue;
    // What the line is missing first, so a line with no cost is still named in the count.
    for (const it of inv.invoice_items ?? []) {
      if (!lineHasCost(it)) {
        skippedLines++;
        skippedSales += sign * Number(it.total);
      }
    }
    // The profit of each line comes from `documentProfit`, the same function the reports screen and
    // the profits screen read: the invoice's discount and extras are shared over its lines by their
    // value, and a return earns its share back. This card used to read the bare line profit
    // (price × qty − cost), so the invoice discount never reached the item rows: a credit sale of
    // 5 × 130 with a 50 discount showed 350 on this list and 300 on the profits screen, same period,
    // same item. One document, one profit.
    for (const it of inv.invoice_items ?? []) {
      const cost = Number(it.unit_cost);
      const price = Number(it.price);
      if (!Number.isFinite(cost) || !Number.isFinite(price) || !lineHasCost(it)) continue;
      if (price < cost) {
        belowCostLines += sign;
        belowCostValue += sign * (price - cost) * (Number(it.qty) || 0);
      }
    }
    const doc = documentProfit(inv, inv.ref_invoice_id ? byId.get(inv.ref_invoice_id) : undefined);
    // **مجموع البنود = ربح الفاتورة.** ربح البند كان بيتعرض مقرّب وهو محسوب غير مقرّب: ٣ بنود × ١٠٠
    // (تكلفة ٩٠) بخصم ١٠ كانت تطلع ربح الفاتورة 20.00 ومجموع البنود 20.01 — واللي بيجمع السطور
    // بإيده يلاقي رقم تالت. كل بند بيتقرّب لقرشين، وفرق التقريب بيتحط على أكبر بند.
    const lineProfits = doc.lines.map((l) => round2(l.profit));
    const drift = round2(doc.total - lineProfits.reduce((sum, v) => sum + v, 0));
    if (Math.abs(drift) > 0.004 && lineProfits.length > 0) {
      let big = 0;
      for (let i = 1; i < lineProfits.length; i++) if (Math.abs(lineProfits[i]!) > Math.abs(lineProfits[big]!)) big = i;
      lineProfits[big] = round2(lineProfits[big]! + drift);
    }
    for (const [li, l] of doc.lines.entries()) {
      const it = l.item;
      // المفتاح `product_id`: صنفين بنفس الاسم كانوا بيتجمّعوا في سطر واحد، وصنف اتغيّر اسمه بيتقسم.
      const itemKey = it.product_id ?? `name:${it.product_name}`;
      const row = byItem.get(itemKey) ?? { name: it.product_name, productId: null, profit: 0, units: 0, lines: 0 };
      if (!row.productId && it.product_id) row.productId = it.product_id;
      row.profit += lineProfits[li] ?? round2(l.profit);
      row.units += l.qty;
      row.lines += sign;
      row.sales = (row.sales ?? 0) + sign * (Number(it.total) || 0);
      byItem.set(itemKey, row);
    }
    // A return lowers the profit of the original invoice it belongs to.
    const key = sign === 1 ? inv.id : inv.ref_invoice_id;
    if (!key) continue;
    const cur =
      byInvoice.get(key) ??
      ({ id: key, number: null, party: "", label: "", profit: 0, day: "" } as RankedInvoice);
    if (sign === 1) {
      cur.number = inv.number ? invoiceNo(inv.number) : null;
      cur.party = inv.party_name || t("نقدي");
      cur.label = `${cur.number ? `#${cur.number} — ` : ""}${cur.party}`;
      cur.day = inv.created_at;
    }
    // `documentProfit` already carries the sign of the document, so a return subtracts itself.
    cur.profit += documentProfit(inv, inv.ref_invoice_id ? byId.get(inv.ref_invoice_id) : undefined).total;
    byInvoice.set(key, cur);
  }

  for (const inv of invoices) {
    if (!inRange(inv.created_at, range, now, win)) continue;
    const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
    if (!sign) continue;
    for (const it of inv.invoice_items ?? []) {
      if (lineHasCost(it)) continue;
      const itemKey = it.product_id ?? `name:${it.product_name}`;
      const row = byItem.get(itemKey) ?? { name: it.product_name, productId: null, profit: 0, units: 0, lines: 0 };
      if (!row.productId && it.product_id) row.productId = it.product_id;
      row.uncosted = true;
      row.uncostedSales = (row.uncostedSales ?? 0) + sign * (Number(it.total) || 0);
      row.sales = (row.sales ?? 0) + sign * (Number(it.total) || 0);
      row.units += sign * (Number(it.qty) || 0);
      byItem.set(itemKey, row);
    }
  }
  /**
   * **الفاتورة اللي مالهاش بنود تتقال، مش تختفي** (٢٨ ديسمبر ٢٠٢٦): بلا بنود = مفيش سطر في ترتيب
   * الأصناف ولا تكلفة، فكانت بتسقط من الترتيب بصمت والرقم يبان أقل من الحقيقة.
   */
  let withoutLines = 0;
  for (const inv of invoices) {
    const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
    if (!sign) continue;
    if (!inRange(inv.created_at, range, now, win)) continue;
    if ((inv.invoice_items ?? []).length === 0) withoutLines += 1;
  }
  const report = buildReport(invoices, [], products, range, now, [], win);
  const items = [...byItem.values()]
    .map((r) => ({ ...r, margin: marginPct(r.profit, r.sales ?? 0) }))
    .sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name, "ar"));
  // Only invoices whose sale line was seen: a return with no original in the period has no row of its own.
  const rankedInvoices = [...byInvoice.values()].filter((v) => v.label).sort((a, b) => b.profit - a.profit);
  return { items, invoices: rankedInvoices, skippedLines, skippedSales, totalProfit: round2(report.grossProfit), withoutLines, belowCostLines, belowCostValue: round2(belowCostValue) };
}

/**
 * How many lines of the period are missing a cost, when a profit card has no figure it can trust.
 *
 * «الفاتورة الأكثر ربحاً — ٠» and «المنتج الأكثر ربحاً: لا مبيعات» were both saying the same wrong
 * thing: the period has sales, but none of them carries a purchase price, so the card was reading a
 * figure nobody worked out as if it were a real one. Zero when the card has a winner with a real
 * profit, or when nothing was sold at all (the card then says «لا مبيعات», which is true).
 */
export function unknownProfitLines(rank: ProfitRanking, which: "item" | "invoice"): number {
  if (rank.skippedLines <= 0) return 0;
  const winner = which === "item" ? rank.items[0] : rank.invoices[0];
  // A winner whose profit is exactly zero, in a period where lines have no cost at all, is the
  // zero this function exists for: it cannot be told apart from "not known".
  if (!winner) return rank.skippedLines;
  return winner.profit === 0 ? rank.skippedLines : 0;
}

/**
 * هل رقم الربح ده صفر حقيقي ولا «مش معروف»؟
 *
 * صفر و«مفيش تكلفة مسجلة» بيبانوا نفس الرقم على الشاشة، والفرق كبير: صفر معناه «بعت ومكسبتش»،
 * ومش معروف معناه «مش عارف». مينا شاف «صفر» في تقرير الأرباح وهو مش عارف الربح، فبيقول الرقم
 * بالاسم بدل ما يخترع صفر.
 */
export function profitIsUnknown(profit: number, uncostedLines: number): boolean {
  /**
   * **أي مدخل «مش معروف» ⇒ الناتج «مش معروف»** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد).
   *
   * القاعدة القديمة كانت بتقول «مجهول» بس لما الربح يساوي صفر: «الربح الإجمالي — مش معروف · ٧ بنود
   * من غير تكلفة» و«صافي الربح −٧٥» في نفس الشاشة. الـ−٧٥ = ٠ − ٧٥ مصروفات: رقم قاطع مبني على
   * مجهول، ومينا يقراه خسارة. القاعدة دلوقتي: **بنود من غير تكلفة ⇒ الربح مش معروف**، مهما كان
   * الرقم اللي طلع — ولما التكلفة تتسجّل، الرقم يظهر لوحده.
   */
  return Number(uncostedLines) > 0;
}

/**
 * ربح كل عميل: نفس نافذة التقرير ونفس قاعدة التكلفة اللي في `profitRanking`.
 *
 * الفرق إن التجميع على الطرف مش على البند، والمبيعات بتتحسب من إجمالي الفاتورة (بعد الخصم
 * والإضافات) عشان الهامش يبقى «الربح ÷ اللي اتباع فعلاً». المرتجع بيقلّل من العميل اللي اترجع منه.
 */
function computeCustomerRanking(
  invoices: Invoice[],
  products: Product[],
  range: ReportRange,
  win: RangeWindow | null,
  now = new Date(),
  costOf?: (p: Product) => number,
): CustomerRanking {
  const costMap = new Map<string, number>();
  for (const p of products) costMap.set(p.id, costOf ? costOf(p) : Number(p.cost_price) || 0);

  const byCustomer = new Map<string, RankedCustomer>();
  // **خريطة بالـid**: المرتجع لازم يشوف فاتورته الأصلية عشان ياخد نصيبه من خصمها، زي `documentProfit`
  // في التقرير. كان بيحسب لوحده (`invoiceDiscountOf` على المرتجع نفسه) فالمرتجع الكامل بيسيب
  // خسارة وهمية −٥٠، والجزئي بيطلع ٤٠ بدل ٦٠ (١٨ ديسمبر ٢٠٢٦).
  const byId = new Map<string, Invoice>();
  for (const inv of invoices) byId.set(inv.id, inv);
  let skippedLines = 0;
  let skippedSales = 0;

  for (const inv of invoices) {
    if (!inRange(inv.created_at, range, now, win)) continue;
    const sign =
      inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
    if (!sign) continue;
    const lines = inv.invoice_items ?? [];
    for (const it of lines) {
      if (!lineHasCost(it)) {
        skippedLines++;
        skippedSales += sign * Number(it.total);
      }
    }
    // فاتورة من غير أي تكلفة مسجّلة: ربحها مش معروف، فمش بنخترع صفر ولا بنحسبها.
    if (lines.length > 0 && !lines.some(lineHasCost)) continue;
    // **نفس دالة التقرير بالحرف** (`documentProfit`): الخصم موزّع على البنود، والمرتجع بياخد
    // نصيبه من خصم أصله، والفاتورة بلا بنود ربحها مش معروف فبتتحسب صفر مش خسارة.
    const dp = documentProfit(inv, sign < 0 && inv.ref_invoice_id ? byId.get(inv.ref_invoice_id) : undefined);
    // **الضريبة مش ربح** و**الخصم موزّع على البنود** و**المرتجع بياخد نصيبه من خصم أصله**:
    // كل ده جوه `documentProfit`، نفس الدالة اللي التقرير وتبويب «حسب العميل» بيستخدموها.
    // القايمة كانت بتحسب لوحدها: مرتجع كامل بيسيب −٥٠، والجزئي ٤٠ بدل ٦٠، والفاتورة المستوردة
    // بلا بنود بتطلع −١٠٠ (١٨ ديسمبر ٢٠٢٦).
    const profit = dp.total;

    const key = inv.party_id ?? inv.party_name ?? "";
    if (!key) continue;
    const row =
      byCustomer.get(key) ??
      ({ name: inv.party_name || t("نقدي"), partyId: inv.party_id ?? null, sales: 0, profit: 0, margin: null, invoices: 0 } as RankedCustomer);
    row.sales += sign * (Number(inv.total) || 0);
    // `documentProfit` بترجّع الربح بإشارته (المرتجع سالب)، فمفيش `sign` هنا تاني.
    row.profit += profit;
    row.invoices += sign;
    byCustomer.set(key, row);
  }

  const customers = [...byCustomer.values()]
    .map((r) => ({ ...r, margin: marginPct(r.profit, r.sales) }))
    .sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name, "ar"));
  return { customers, skippedLines, skippedSales };
}

/**
 * حزام تاني جوه الدالة نفسها، مش على الشاشة اللي بتفتحها.
 *
 * القفل اللي على الشاشة بيتنسى: أي راوت جديد بيعرض أرقام الربح بيفتح على المستخدم المجاني لو
 * محدش افتكر يحطّ `LockedFeature`. الدالتين دول مصدر كل رقم ربح في البرنامج، فبيتأكدوا من التفعيل
 * بنفسهم وبيرجعوا `null` بدل الأرقام. أي شاشة بتنسى القفل بتلاقي `null` فمافيش رقم بيتسرّب.
 */
export function profitRanking(
  invoices: Invoice[],
  products: Product[],
  range: ReportRange,
  win: RangeWindow | null,
  now = new Date(),
  costOf?: (p: Product) => number,
): ProfitRanking | null {
  if (!featureUnlocked("advancedReports")) return null;
  return computeRanking(invoices, products, range, win, now, costOf);
}

export function profitRankingByCustomer(
  invoices: Invoice[],
  products: Product[],
  range: ReportRange,
  win: RangeWindow | null,
  now = new Date(),
  costOf?: (p: Product) => number,
): CustomerRanking | null {
  if (!featureUnlocked("advancedReports")) return null;
  return computeCustomerRanking(invoices, products, range, win, now, costOf);
}
