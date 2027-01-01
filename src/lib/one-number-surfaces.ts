import { agingBuckets, displayedBalance, invoiceBalance, statementRows } from "./accounting";
import { deviceBalancesFor } from "./party-balances";
import { openingForPaper, paperAccountFor } from "./paper-account";
import { statementPaymentsFor } from "./statement-docs";
import { inventoryValue } from "./inventory-source";
import { stockValue } from "./warehouse-stock";
import { shownPurchaseCost } from "./last-purchase-cost";
import type { Cheque, Invoice, Party, Payment, Product } from "./types";

/**
 * **رقم الطرف على كل شاشة، من مكان واحد** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الشاشات بتحسب رصيد الطرف بأربع طرق مختلفة (`devicePartyBalances`، `statementRows`،
 * `invoiceBalance`، وملخص السيرفر)، وكل مرة بتتصلح واحدة بيتفتح فرق في التانية. الملف ده بيسمّي
 * كل سطح باسمه وبيوصف بالظبط السلسلة اللي الشاشة بتعملها — والحارس (`one-number-surfaces.test.ts`)
 * بيسأل كل الأسطح على fixture واحد ويقارن الأرقام.
 *
 * الرقم ليه عيلتين، مش واحدة:
 * - **الرصيد** (بالسالب لما العميل له فلوس): القايمة، الرئيسية، الكشف، شاشة الفاتورة، الورق،
 *   الواتساب، الإكسل.
 * - **المستحق** (`max(الرصيد, 0)`): التحصيلات، التذكير، وخانات ٣٠/٦٠/٩٠.
 *
 * القاعدة: جوّه كل عيلة، كل الأسطح = نفس الرقم. أي اختلاف بيطلع في التست باسم السطحين والرقمين.
 */

export interface PartyFixture {
  party: Party;
  invoices: Invoice[];
  payments: Payment[];
  cheques: Cheque[];
  /** الافتتاحي اللي لسه في مخزنه على الجهاز (مش في صف الطرف). */
  pendingOpening?: number;
  /** الفاتورة اللي شاشتها مفتوحة. */
  invoice: Invoice;
  /** الافتراضي عميل. */
  partyType?: "customer" | "supplier";
  /**
   * **الحساب كله** لما اللي الشاشة شايفاه مقطوع (٢٨ ديسمبر ٢٠٢٦).
   *
   * الشاشة في أول رسم بتاخد قايمة مقطوعة بالسقف (`offline-cache.ts:1391`: فواتير ٥٠٠، سندات ٢٠٠)،
   * والباقي بييجي بعد كده. الرصيد الختامي لازم يتحسب على الحساب كله، مش على الصفحة — فالحارس
   * بيسأل الرقمين ويقارنهم.
   */
  allInvoices?: Invoice[];
  allPayments?: Payment[];
  /**
   * نسخ قديمة من سندات الحساب (كاش مش متحدّث): نفس المعرّف بقيمة قديمة. الشاشة ممكن تقراها
   * والرصيد يتحسب من غيرها — وده اللي طلّع ١٢٣٬٣٧٨٫٠٠ بدل ١٢٤٬٤٦٢٫٣٦.
   */
  stalePayments?: Payment[];
}

export interface SurfaceFigure {
  surface: string;
  /** الملف/السطر اللي السلسلة دي بتتنفّذ فيه — بيطلع في رسالة الفشل. */
  where: string;
  value: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** الأرصدة من مستندات الجهاز — اللي `balancesOfParties` بتسلّمه لكل شاشة. */
export function fixtureBalanceMap(f: PartyFixture) {
  return deviceBalancesFor(
    [{ ...f.party, opening_balance: openingForPaper(f.party.opening_balance, f.pendingOpening) }],
    f.invoices,
    f.payments,
  );
}

/** الرصيد من **كل** مستندات الحساب (مش الصفحة اللي الشاشة شايفاها). */
export function ledgerTotal(f: PartyFixture): number {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  const map = deviceBalancesFor(
    [{ ...f.party, opening_balance: opening }],
    f.allInvoices ?? f.invoices,
    f.allPayments ?? f.payments,
  );
  return round2(displayedBalance({ map, withOpening: true }, f.partyType ?? "customer", f.party.id, opening, f.pendingOpening));
}

/** الرصيد اللي شاشة القايمة/الرئيسية/التحصيلات بتعرضه للطرف. */
export function fixtureBalance(f: PartyFixture): number {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  return round2(
    displayedBalance(
      { map: fixtureBalanceMap(f), withOpening: true },
      f.partyType ?? "customer",
      f.party.id,
      opening,
      f.pendingOpening,
    ),
  );
}

/** عيلة «الرصيد»: كل الأسطح لازم تقول نفس الرقم. */
export function partyBalanceSurfaces(f: PartyFixture): SurfaceFigure[] {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  const balance = fixtureBalance(f);

  const rows = statementRows(f.party.id, opening, f.invoices, f.payments, f.partyType ?? "customer", f.cheques);
  // **آخر حركة مش آخر سطر**: «شيك تحت التحصيل» سطر ملاحظة رصيده صفر — نفس قاعدة الشاشة
  // (`statement.$kind.$id.tsx:470`). من غيرها كشف أي عميل عنده شيك تحت التحصيل بيقول ٠.
  const lastMovement = [...rows].reverse().find((r) => !(r as { info?: boolean }).info);
  const closing = lastMovement ? lastMovement.balance : opening;

  const onScreen = invoiceBalance(f.invoice, opening, f.invoices, f.payments, f.partyType ?? "customer");
  const paper = paperAccountFor({
    invoice: f.invoice,
    partyType: f.partyType ?? "customer",
    openingBalance: opening,
    invoices: f.invoices,
    payments: f.payments,
  });

  return [
    { surface: "قايمة العملاء", where: "parties.tsx — displayedBalance", value: balance },
    { surface: "الرئيسية", where: "index.tsx — displayedBalance (side)", value: balance },
    { surface: "ملف الإكسل", where: "parties.tsx — exportCsv (displayedBalance لكل صف)", value: balance },
    { surface: "كشف الحساب", where: "statement.$kind.$id.tsx — statementRows (آخر حركة)", value: closing },
    /**
     * **الرصيد الختامي بيتقارن بالحساب كله، مش بآخر سطر في الصفحة** (٢٨ ديسمبر ٢٠٢٦).
     * السطح ده هو اللي بيلقط «١٢٣٬٣٧٨٫٠٠ على حساب ١٢٤٬٤٦٢٫٣٦» و«١٦٣٬٢٩٠ على حساب ٠٫٠٠».
     */
    { surface: "الرصيد الختامي", where: "statement.$kind.$id.tsx:470 — آخر حركة في الصفحة", value: closing },
    { surface: "الحساب كله", where: "party-balances.ts:38 — devicePartyBalances على كل المستندات", value: ledgerTotal(f) },
  ];
}

/**
 * **الرصيد «بعد هذه الفاتورة»** — اللي شاشة الفاتورة والورق والواتساب بيطبعوه.
 *
 * ده مش رصيد الحساب دلوقتي: الفاتورة القديمة بتطبع الرصيد اللي كان بعدها. الأسطح التلاتة دي لازم
 * تتطابق مع بعضها، وبتختلف عن رصيد الحساب بمقدار الحركات اللي بعد الفاتورة — والفرق ده مقصود
 * ومكتوب باسمه على الورق («رصيد الحساب بعد الفاتورة»).
 */
export function invoiceAsOfSurfaces(f: PartyFixture): SurfaceFigure[] {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  const onScreen = invoiceBalance(f.invoice, opening, f.invoices, f.payments, f.partyType ?? "customer");
  const paper = paperAccountFor({
    invoice: f.invoice,
    partyType: f.partyType ?? "customer",
    openingBalance: opening,
    invoices: f.invoices,
    payments: f.payments,
  });
  return [
    { surface: "شاشة الفاتورة", where: "invoice.$id.tsx — invoiceBalance(openingForPaper)", value: onScreen.current },
    { surface: "الورق/PDF", where: "paper-account.ts — paperAccountFor", value: paper ? paper.current : onScreen.current },
    { surface: "رسالة الواتساب", where: "share.ts — invoiceText/invoiceHtml (bal.current)", value: onScreen.current },
  ];
}

/**
 * **الكشف بعد مسح الكاش** (٢٨ ديسمبر ٧٠٧٢) — حالة سامي عبد الله.
 *
 * سند واحد بنسختين: نسخة قديمة في القايمة العامة (٦٧٧٫٢٧ مثلًا) ونسخة صح في صفوف الطرف. الكشف
 * بيدمجهم بـ`statementPaymentsFor` اللي بتخلّي **العامة تكسب**، والرصيد بيتحسب من صفوف الطرف.
 * النتيجة: الكشف والرصيد رقمين لنفس الحساب.
 */
export function statementAfterCacheClearSurfaces(f: PartyFixture): SurfaceFigure[] {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  const stale = f.stalePayments ?? [];
  const merged = statementPaymentsFor(f.payments, stale, f.party.id) ?? f.payments;
  const rows = statementRows(f.party.id, opening, f.invoices, merged, f.partyType ?? "customer", f.cheques);
  const lastMovement = [...rows].reverse().find((r) => !(r as { info?: boolean }).info);
  return [
    {
      surface: "كشف الحساب بعد مسح الكاش",
      where: "statement-docs.ts:39 — statementPaymentsFor (القايمة العامة بتكسب)",
      value: lastMovement ? lastMovement.balance : opening,
    },
    { surface: "الحساب كله", where: "party-balances.ts:38 — devicePartyBalances", value: ledgerTotal(f) },
  ];
}

/**
 * **الكشف على قايمة مقطوعة** (٢٨ ديسمبر ٢٠٢٦) — الحالة التانية.
 *
 * الشاشة في أول رسم بتاخد `FIRST_PAINT_ROWS` (`offline-cache.ts:1391`: فواتير ٥٠٠ · سندات ٢٠٠)،
 * والرصيد الختامي بيتحسب من الصفحة دي (`statement.$kind.$id.tsx:470`). لو الحساب أكبر من السقف،
 * الرقم الختامي أقل من الحساب لحد ما الـhydration يخلص — ولو فشل، بيفضل غلط.
 */
export function statementOnPageSurfaces(f: PartyFixture): SurfaceFigure[] {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  const rows = statementRows(f.party.id, opening, f.invoices, f.payments, f.partyType ?? "customer", f.cheques);
  const lastMovement = [...rows].reverse().find((r) => !(r as { info?: boolean }).info);
  return [
    {
      surface: "كشف الحساب على صفحة",
      where: "statement.$kind.$id.tsx:470 — آخر حركة في الصفحة المقطوعة",
      value: lastMovement ? lastMovement.balance : opening,
    },
    { surface: "الحساب كله", where: "party-balances.ts:38 — devicePartyBalances على كل المستندات", value: ledgerTotal(f) },
  ];
}

/** عيلة «المستحق»: التحصيلات والتذكير والخانات. */
export function partyOwedSurfaces(f: PartyFixture): SurfaceFigure[] {
  const opening = openingForPaper(f.party.opening_balance, f.pendingOpening);
  const owed = round2(Math.max(fixtureBalance(f), 0));
  const aging = agingBuckets(f.party.id, opening, f.invoices, f.payments, f.partyType ?? "customer");
  const tiles = round2(aging.d0_30 + aging.d31_60 + aging.d61_90 + aging.over90);
  return [
    { surface: "التحصيلات — صف الطرف", where: "collections.tsx — displayedBalance", value: owed },
    { surface: "تذكير الواتساب", where: "reminders.tsx — max(displayedBalance,0)", value: owed },
    { surface: "التحصيلات — العنوان", where: "collections-total.ts — headlineTotal", value: owed },
    { surface: "التحصيلات — خانات ٣٠/٦٠/٩٠", where: "collections-total.ts — bucketTotals", value: tiles },
  ];
}

/** قيمة المخزون: الشاشة والورق والواتساب والمخازن. */
export function stockValueSurfaces(products: Product[], purchaseCosts?: Map<string, number> | null): SurfaceFigure[] {
  const screen = inventoryValue(products, purchaseCosts);
  const whatsapp = inventoryValue(products, purchaseCosts);
  const warehouses = stockValue(products.map((p) => ({ qty: Number(p.qty) || 0, cost: shownPurchaseCost(p, purchaseCosts).value })));
  return [
    { surface: "شاشة المخزون/الورق", where: "inventory-source.ts — inventoryValue", value: screen.cost },
    { surface: "واتساب المخزون", where: "inventory.tsx — paperTotals.cost", value: whatsapp.cost },
    { surface: "المخازن", where: "warehouse-stock.ts — stockValue", value: warehouses.value },
  ];
}

/**
 * الشاشات اللي الحارس بيسألها. مكتوبة بالإيد: شاشة جديدة لازم تتضاف هنا، ومفيش اكتشاف تلقائي
 * عشان ما تعدّيش شاشة بالغلط.
 */
export const GUARDED_SURFACES = [
  "الرصيد الختامي",
  "قايمة العملاء",
  "الرئيسية",
  "التحصيلات",
  "كشف الحساب",
  "شاشة الفاتورة",
  "الورق/PDF",
  "رسالة الواتساب",
  "ملف الإكسل",
  "تذكير الواتساب",
  "المخازن",
  "الحساب كله",
  "كشف الحساب بعد مسح الكاش",
  "كشف الحساب على صفحة",
] as const;

/** كل الأسطح اللي الحارس بيسألها على fixture واحد، في نداء واحد. */
export function allSurfaces(f: PartyFixture, products: Product[], purchaseCosts?: Map<string, number> | null): SurfaceFigure[] {
  return [
    ...partyBalanceSurfaces(f),
    ...invoiceAsOfSurfaces(f),
    ...partyOwedSurfaces(f),
    ...statementAfterCacheClearSurfaces(f),
    ...statementOnPageSurfaces(f),
    ...stockValueSurfaces(products, purchaseCosts),
  ];
}

/**
 * **سجل الشاشات: كل شاشة في المشروع لازم تكون مكتوبة هنا** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الحارس بيسأل الأسطح المعروفة، لكن شاشة جديدة مش في القايمة كانت هتعدّي من غير ما حد ياخد باله.
 * السجل ده بيمنع ده: كل ملف في `src/routes` لازم يكون له سطر — يا إما بيستخدم رقم من الأسطح
 * المحروسة (`surfaces`)، يا إما متسجل إنه **مش شاشة أرقام** (`noNumbers`) بسبب مكتوب.
 *
 * تست `one-number-surfaces.test.ts` بيقرا مجلد الشاشات وبيفشل لو فيه ملف مش في السجل. التسجيل
 * إجباري، ومفيش اكتشاف تلقائي للأسطح نفسها.
 */
export interface RouteEntry {
  /** المسار نسبةً لـ`src/routes`. */
  route: string;
  /** الأسطح اللي الشاشة دي بتعرضها. */
  surfaces?: string[];
  /** أو: الشاشة مش بتعرض رقم من الأرقام المحروسة — والسبب مكتوب. */
  noNumbers?: string;
}

export const ROUTE_REGISTRY: RouteEntry[] = [
  { route: "__root.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/about.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/accounts.tsx", surfaces: ["قايمة العملاء"] },
  { route: "_authenticated/activation-requests.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/activity.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/backup.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/balance-audit.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/cheques.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/collections.tsx", surfaces: ["التحصيلات"] },
  { route: "_authenticated/companies.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/custody.tsx", noNumbers: "بيقرا الأرقام من دوالها (مش بيحسب رقم تاني)" },
  { route: "_authenticated/expenses.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/import-legacy.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/import-sheet.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/index.tsx", surfaces: ["الرئيسية"] },
  { route: "_authenticated/install-stats.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/inventory.tsx", surfaces: ["شاشة المخزون/الورق", "واتساب المخزون"] },
  { route: "_authenticated/invoice.$id.tsx", surfaces: ["شاشة الفاتورة"] },
  { route: "_authenticated/invoices.tsx", noNumbers: "بيقرا الأرقام من دوالها (مش بيحسب رقم تاني)" },
  { route: "_authenticated/item-search.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/new-invoice.tsx", surfaces: ["شاشة الفاتورة"] },
  { route: "_authenticated/new-order.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/notifications.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/orders.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/parties.tsx", surfaces: ["قايمة العملاء", "ملف الإكسل"] },
  { route: "_authenticated/payments.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/permission-report.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/permissions.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/price-lists.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/pricing.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/product-movement.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/products.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/profit-rank.tsx", noNumbers: "بيقرا الأرقام من دوالها (مش بيحسب رقم تاني)" },
  { route: "_authenticated/profits.tsx", noNumbers: "بيقرا الأرقام من دوالها (مش بيحسب رقم تاني)" },
  { route: "_authenticated/promotions.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/quotations.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/receivables.tsx", surfaces: ["العملاء اللي عليهم فلوس", "ملف الإكسل"] },
  { route: "_authenticated/reminders.tsx", surfaces: ["تذكير الواتساب"] },
  { route: "_authenticated/reports.tsx", noNumbers: "بيقرا الأرقام من دوالها (مش بيحسب رقم تاني)" },
  { route: "_authenticated/route.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/settings.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/statement.$kind.$id.tsx", surfaces: ["كشف الحساب"] },
  { route: "_authenticated/uncosted.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/visits.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "_authenticated/warehouses.tsx", surfaces: ["المخازن"] },
  { route: "auth.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "order.$token.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "privacy.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
  { route: "reset-password.tsx", noNumbers: "مفيش فيها أي من دوال الأرقام المحروسة" },
];
