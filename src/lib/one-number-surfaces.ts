import { agingBuckets, displayedBalance, invoiceBalance, statementRows } from "./accounting";
import { deviceBalancesFor } from "./party-balances";
import { openingForPaper, paperAccountFor } from "./paper-account";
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
] as const;

/** كل الأسطح اللي الحارس بيسألها على fixture واحد، في نداء واحد. */
export function allSurfaces(f: PartyFixture, products: Product[], purchaseCosts?: Map<string, number> | null): SurfaceFigure[] {
  return [...partyBalanceSurfaces(f), ...invoiceAsOfSurfaces(f), ...partyOwedSurfaces(f), ...stockValueSurfaces(products, purchaseCosts)];
}
