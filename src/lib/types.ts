import { t } from "./i18n";

export type InvoiceType =
  "cash_sale" | "credit_sale" | "purchase" | "sale_return" | "purchase_return";
export type PartyType = "customer" | "supplier";

/**
 * Which way a voucher moved the money. In = we received it (a customer paying us, a supplier
 * paying us back). Out = we paid it (a customer getting money back, a supplier being paid).
 */
export type PaymentDirection = "in" | "out";
export type PartyKind = "customers" | "suppliers";

export interface Product {
  id: string;
  name: string;
  code: string | null;
  unit: string;
  cost_price: number;
  sale_price: number;
  qty: number;
  min_qty: number;
  /** Second sellable unit (e.g. carton); unit2_factor base units per one unit2. */
  unit2_name?: string | null;
  unit2_factor?: number | null;
  unit2_price?: number | null;
  /** قسم الصنف (product_categories) — فاضي يعني «بدون قسم». */
  category_id?: string | null;
  /**
   * إيقاف الصنف: التاريخ اللي اتوقف فيه، أو null وهو بيتباع. الصنف ما بيتمسحش —
   * تاريخه في الفواتير القديمة بيفضل زي ما هو، وبيعته بترجع بتعديل واحد.
   */
  stopped_at?: string | null;
  created_at: string;
}

/** True when the item is stopped (إيقاف صنف): مش بيتباع، بس موجود في الأصناف وتاريخه محفوظ. */
export function isStopped(p: Product): boolean {
  return !!p.stopped_at;
}

/**
 * How many base units one of the line's units holds.
 *
 * An order taken through the public link carries the unit the customer picked and a factor of 1
 * (that form cannot know the carton size), so a line for 5 cartons arrived as 5 pieces when it was
 * invoiced: stock fell by 5 instead of 100. The product knows its own carton, so it answers here.
 */
export function unitFactorFor(p: Product | null | undefined, unit: string | null | undefined): number {
  if (!p || !unit) return 1;
  const wanted = unit.trim();
  if (!wanted) return 1;
  if (hasUnit2(p) && (p.unit2_name ?? "").trim() === wanted) return Number(p.unit2_factor) || 1;
  return 1;
}

/** True when the product has a usable second unit. */
export function hasUnit2(p: Product): boolean {
  return !!p.unit2_name && Number(p.unit2_factor) > 0;
}

/** Stock in mixed units: "2 كرتونة و 5 كيس". Handles both configurations: carton as the second unit (factor 20) or as the base unit with the piece as second unit (factor 0.05). Plain base-unit quantity when there is no second unit or stock is zero/negative. */
/**
 * **`undefined` مش وحدة** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع): صنف جاي من ملف استيراد من غير `unit`
 * كان بيتعرض «المتوفر: 3 undefined». أي وحدة فاضية أو مكتوبة `"undefined"` بتبقى «قطعة».
 */
export function unitText(unit: string | null | undefined): string {
  const v = String(unit ?? "").trim();
  return v && v !== "undefined" && v !== "null" ? v : "قطعة";
}

export function formatStockQty(p: Product): string {
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const qty = Number(p.qty) || 0;
  if (!hasUnit2(p) || qty <= 0) return `${money(qty)} ${unitText(p.unit)}`;
  const f = Number(p.unit2_factor) || 1;
  // f >= 1: unit2 is the big unit (f base units each). 0 < f < 1: the base unit is the big one and unit2 is the small one (f base units each).
  const bigName = f >= 1 ? unitText(p.unit2_name as string) : unitText(p.unit);
  const smallName = f >= 1 ? unitText(p.unit) : unitText(p.unit2_name as string);
  const big = f >= 1 ? Math.floor(qty / f) : Math.floor(qty);
  const remBase = f >= 1 ? qty - big * f : qty - big;
  const rem = Math.round((f >= 1 ? remBase : remBase / f) * 100) / 100;
  if (big <= 0) return `${money(rem)} ${smallName}`;
  if (rem <= 0) return `${money(big)} ${bigName}`;
  return `${money(big)} ${bigName} ${t("و")} ${money(rem)} ${smallName}`;
}

export interface Party {
  /** قايمة أسعار العميل؛ فاضية = القايمة الافتراضية للشركة. */
  price_list_id?: string | null;
  id: string;
  /** Max allowed outstanding balance for a customer (0 = no limit). */
  credit_limit?: number | null;
  name: string;
  /** كود الحساب اللي بيتكتب بإيده (مثال 13136)؛ فاضي يعني مفيش كود. */
  code?: string | null;
  phone: string | null;
  address: string | null;
  /** لوكيشن الطرف على الخريطة. **nullable**: اللي مالوش لوكيشن ما بيظهرش على الخريطة. */
  lat?: number | null;
  lng?: number | null;
  opening_balance: number;
  /** العميل/المورد متوقف: بيختفي من القوايم الجديدة وتاريخه بيفضل (بديل الحذف). */
  active?: boolean | null;
  created_at: string;
}

export interface InvoiceItem {
  id?: string;
  invoice_id?: string;
  product_id: string | null;
  product_name: string;
  unit: string;
  qty: number;
  price: number;
  total: number;
  /** Line discount percent (0-100). */
  discount?: number | null;
  /**
   * تاريخ انتهاء البند (YYYY-MM-DD) — بيتدخل على بند الشراء. **nullable**: بند قديم مالهوش تاريخ،
   * وما بنخترعش تاريخ له عشان ما يطلعش تنبيه كداب.
   */
  expiry_date?: string | null;
  /** Base units per one unit on this line (1 for the base unit, e.g. 12 for a carton). */
  unit_factor?: number | null;
  /** Quantity promotion applied to this line (name, kind, and the amount it gave away). */
  promo_id?: string | null;
  promo_name?: string | null;
  promo_kind?: "percent" | "amount" | "bonus" | null;
  promo_discount?: number | null;
  /** Cost per unit when the line was saved (keeps old profit stable). */
  unit_cost?: number | null;
}

export interface ExtraCharge {
  name: string;
  amount: number;
}

export const EXTRA_CHARGE_PRESETS = ["تحميل", "تعبئة", "توصيل"] as const;

export function invoiceExtras(inv: { extra_charges?: ExtraCharge[] | null }): ExtraCharge[] {
  return Array.isArray(inv.extra_charges)
    ? inv.extra_charges.filter((e) => Number(e.amount) > 0)
    : [];
}

/**
 * بلوك حساب الفاتورة **المحفوظ عليها وقت الحفظ** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الحساب السابق · إجمالي الفاتورة · الإجمالي · المدفوع · الباقي · رصيد الحساب بعد الفاتورة — كلهم
 * أرقام محسوبة لحظة الحفظ (`invoice-balance-block.ts`)، وكل مخرج للفاتورة بيقراهم من هنا. الفاتورة
 * القديمة مالهاش الحقل ده وبتفضل تتحسب زي ما هي.
 */
export interface InvoiceBalanceBlock {
  /** الحساب السابق: رصيد الطرف قبل الفاتورة. */
  previous: number;
  /** أثر الفاتورة على الحساب (سالب للمرتجع). */
  effect: number;
  /** إجمالي الفاتورة وقت الحفظ. */
  total: number;
  /** الإجمالي: السابق + الفاتورة (أو السابق − المرتجع). */
  grand: number;
  /** المدفوع اللي اتحسب على الفاتورة (المدفوع + أي سند مربوط بيها). */
  paid: number;
  /** الباقي من الفاتورة. */
  remaining: number;
  /** رصيد الحساب بعد الفاتورة. */
  current: number;
  /**
   * **رصيد الطرف النهاردة** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٤٧٦): آخر سطر في كشف الحساب — كل الفواتير وكل
   * السندات، مش الرصيد بعد الفاتورة. الورق بيطبع ده آخر سطر، فلازم يتخزن مع البلوك، وإلا الفاتورة
   * القديمة تطبع «بعد الفاتورة» مكان «الرصيد النهاردة» بعد ما تتقرا من المخزّن.
   */
  closing?: number;
  /** زيادة دفعها فوق الفاتورة واتخصمت من القديم. */
  overpaid?: number;
  /** إمتى الحساب ده اتاخد (ISO). */
  saved_at: string;
}

export interface Invoice {
  id: string;
  number: string | null;
  invoice_type: InvoiceType;
  party_id: string | null;
  party_name: string | null;
  party_phone: string | null;
  subtotal: number;
  /**
   * الخصم على الفاتورة **بالجنيه** دايمًا — ده الرقم اللي بيتطبع وبيتحسب منه الإجمالي.
   * لما `discount_kind = 'percent'`، الرقم ده محسوب من `discount_pct` وبيفضل هو المصدر للمبلغ.
   */
  discount: number;
  /** الخصم مدخل بأي شكل: مبلغ (`amount`) أو نسبة (`percent`). الافتراضي `amount`. */
  discount_kind?: "amount" | "percent" | null;
  /** النسبة اللي المستخدم كتبها (0-100) — للعرض وإعادة الحساب بس، مش للمبلغ. */
  discount_pct?: number | null;
  /** Named extra charges (loading, packing, delivery...) added on top of the items. */
  extra_charges?: ExtraCharge[] | null;
  extra_total?: number | null;
  total: number;
  paid_amount: number;
  /**
   * **«المدفوع اتسجّل»** (٢٥ ديسمبر ٢٠٢٦): الفاتورة الجديدة بتكتب `paid_amount` صريح (حتى لو صفر)،
   * فالصفر معناه «مادفعش». الفواتير القديمة مالهاش الحقل، فبتفضل على القاعدة القديمة (النقدي مدفوع
   * بالكامل) — أرصدة قديمة ما تتغيّرش.
   *
   * الحقل لازم يعدّي في **كل** إعادة بناء للصف (الطابور، التعديل، الميرور)، وإلا `paidOnInvoice`
   * بتشوفه فاضي وترجع للقاعدة القديمة: الشاشة تقرا `paid_amount` خام وتقول «مدفوع ٠»، والكشف يقرا
   * من الطابور ويقول «مدفوع مع الفاتورة = الإجمالي» — رقمين لنفس الفاتورة.
   */
  payment_recorded?: boolean | null;
  /** How the paid amount was split across methods. Breakdown only — never a second figure. */
  paid_parts?: PaidPart[] | null;
  /**
   * **أرقام الحساب وقت الحفظ** (٢٨ ديسمبر ٢٠٢٦): الحساب السابق والإجمالي والمدفوع والباقي محسوبين
   * مرة واحدة وقت الحفظ ومخزّنين على الفاتورة، وكل مخرج بيقراهم (`invoice-balance-block.ts`).
   * `null`/غايب = فاتورة قديمة، بتتحسب زي ما هي.
   */
  balance_block?: InvoiceBalanceBlock | null;
  /**
   * **علامة المرتجع الزيادة** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): المستند بيتحفظ زي ما هو، وبيتعلّم بالكمية
   * اللي زادت عن المباع والسبب — عشان يظهر في قايمة يفتحها، مش يتقبل صامت ولا يترفض.
   */
  return_flag?: { at?: string; reason: string; items: { product_id: string; sold: number; returned: number; excess: number }[] } | null;
  notes: string | null;
  stock_applied: boolean;
  /** For returns: the invoice being returned. */
  ref_invoice_id?: string | null;
  /** For returns: «cash» means money went back to the party, «account» means a credit note. */
  refund_kind?: string | null;
  /** For a cash return: how much actually went back. The server computes it; the device mirrors it. */
  refund_cash?: number | null;
  /** Warehouse whose stock this invoice adjusted. */
  warehouse_id?: string | null;
  /** The branch the invoice was made in. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  created_by?: string;
  created_at: string;
  invoice_items?: InvoiceItem[];
}

export interface Quotation {
  id: string;
  number: string | null;
  party_id: string | null;
  party_name: string | null;
  party_phone: string | null;
  items: InvoiceItem[];
  discount: number;
  extra_charges?: ExtraCharge[] | null;
  total: number;
  notes: string | null;
  /** The branch it was made in. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  /** The invoice this quotation became. Set once, so it cannot be invoiced twice. */
  invoice_id?: string | null;
  created_by?: string;
  created_at: string;
}

/**
 * An order: what a customer asked for, with a delivery date. It is not an invoice and touches
 * neither stock nor balances; it becomes one only when it is delivered and turned into a sale.
 */
export interface Order {
  id: string;
  number: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  items: InvoiceItem[];
  delivery_date: string | null;
  status: "open" | "done" | "canceled";
  notes: string | null;
  invoice_id: string | null;
  created_by?: string;
  created_at: string;
  updated_at?: string;
}

/** A customer asked for something that was not in stock: buy it, and tell him when it arrives. */
export interface WantedItem {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  product_id: string | null;
  product_name: string;
  unit: string | null;
  qty: number;
  order_id: string | null;
  status: "open" | "ordered" | "done";
  note: string | null;
  created_at: string;
}

export interface Promotion {
  id: string;
  product_id: string;
  name: string;
  min_qty: number;
  kind: "percent" | "amount" | "bonus";
  value: number;
  starts_on: string | null;
  ends_on: string | null;
  active: boolean;
  created_at?: string;
}

export interface Visit {
  id: string;
  customer_id: string | null;
  customer_name: string;
  note: string | null;
  /** The branch it was recorded in. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  created_by?: string;
  visited_at: string;
}

export interface Advance {
  id: string;
  member_id: string;
  kind: "give" | "settle";
  amount: number;
  note: string | null;
  /** The branch it was recorded in. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  created_by?: string;
  created_at: string;
}

export interface MemberTarget {
  company_id?: string;
  user_id: string;
  month: string;
  target: number;
  commission_pct: number;
  /** Fixed monthly salary (added to the commission in the dues report). */
  salary?: number;
}

export interface Payment {
  /** The branch this row belongs to. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  /**
   * **رقم السند** (٢٤ ديسمبر ٢٠٢٤، ٣٣٥): السندات كانت بتتحفظ من غير رقم، فالقايمة وكشف الحساب
   * بيعرضوا «سند قبض» بلا رقم بينما الفواتير ليها أرقام. الرقم بيتولّد على الجهاز من نفس العدّاد
   * المشترك، والسندات القديمة بتاخده مرة واحدة بترتيب تاريخها.
   */
  number?: string | null;
  id: string;
  party_type: PartyType;
  party_id: string | null;
  party_name: string | null;
  /**
   * The invoice this voucher was paid against, when he picked one. Optional and display-only: a
   * voucher with no invoice behaves exactly as before, and no balance reads this column.
   */
  invoice_id?: string | null;
  amount: number;
  /**
   * Which way the money moved. Absent on rows written before vouchers had a direction, and on
   * rows an older APK still writes: those mean the party's normal direction, which is what the
   * database filled in for every row that already existed.
   */
  direction?: PaymentDirection;
  notes: string | null;
  created_at: string;
  /** How the money arrived (نقدي / تحويل بنكي / محفظة إلكترونية / شيك); older rows have none. */
  method?: string | null;
  /** Cheque number or transfer reference, when the method has one. */
  reference?: string | null;
  /**
   * The voucher this row is a part of. A collection paid cash + InstaPay + wallet is three rows
   * sharing one group_id, so it prints, edits and deletes as one receipt. Null = a whole voucher.
   */
  group_id?: string | null;
  /**
   * **رقم السند** — عرض وطباعة بس، مش عمود في القاعدة: الرقم بيتولّد على الجهاز وبيتخزن في خزنته
   * (`voucher-numbers.ts`)، والصف ده بيمشي مع السند للورق. عيب ٣٣٥، ٢٤ ديسمبر ٢٠٢٦.
   */
  voucher_no?: string | null;
  created_by?: string;
}

/** One method's share of an invoice's paid amount. The money itself lives in paid_amount. */
export interface PaidPart {
  method: string;
  amount: number;
  reference?: string | null;
}

/** A customer's cheque: money later, not money now. Only «محصل» reaches the customer's balance. */
export type ChequeStatus = "pending" | "collected" | "returned";

export interface Cheque {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  amount: number;
  cheque_number: string | null;
  bank: string | null;
  /** The branch it was recorded in. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  due_date: string;
  status: ChequeStatus;
  collected_at?: string | null;
  returned_at?: string | null;
  payment_id?: string | null;
  notes?: string | null;
  created_at: string;
  created_by?: string;
}

/** قايمة أسعار: مجموعة أسعار بيع للعميل، والقايمة الافتراضية هي اللي بتتطبق لو مالوش قايمة. */
export interface PriceList {
  id: string;
  name: string;
  is_default: boolean;
  created_at: string;
}

/** سعر صنف في قايمة. القايمة اللي مالهاش صف للصنف بترجع لسعر الصنف نفسه. */
export interface PriceListPrice {
  id: string;
  list_id: string;
  product_id: string;
  price: number;
}

export interface Expense {
  /** The branch this row belongs to. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  id: string;
  description: string;
  category: string;
  amount: number;
  /** Path of the receipt photo in the receipts storage bucket. */
  receipt_path?: string | null;
  created_at: string;
  created_by?: string;
}

export interface Warehouse {
  id: string;
  company_id?: string;
  name: string;
  kind: "main" | "vehicle";
  member_id: string | null;
  created_at: string;
  /** The branch this warehouse belongs to (stock is per branch). */
  branch_id?: string | null;
}

export interface ProductStock {
  /** The branch this row belongs to. Null/absent on rows saved before branches existed. */
  branch_id?: string | null;
  product_id: string;
  warehouse_id: string;
  qty: number;
}

export interface StockTransfer {
  id: string;
  created_by?: string;
  from_warehouse: string;
  to_warehouse: string;
  product_id: string;
  product_name: string | null;
  qty: number;
  created_at: string;
  branch_id?: string | null;
}

export interface ActivityEntry {
  id: number;
  actor: string;
  action: "create" | "update" | "delete";
  entity: string;
  entity_label: string | null;
  /** What changed, when the screen that made the change could say it (e.g. نقدي ← آجل). */
  note?: string | null;
  created_at: string;
}

export interface AppNotification {
  id: number;
  kind: string;
  message: string;
  actor: string | null;
  entity_id: string | null;
  read_by: string[];
  created_at: string;
}

export interface AppSettings {
  user_id: string;
  store_name: string;
  phone: string | null;
  address: string | null;
  currency: string;
  whatsapp_country_code: string;
  pricing_mode: "global" | "party" | "list";
  app_pin_hash: string | null;
  invoice_footer: string | null;
  /** Company logo (path in the branding storage bucket), shown on printed/PDF invoices. */
  logo_path?: string | null;
  rep_name: string | null;
  rep_phone: string | null;
  language: string;
  currency_code: string | null;
  /** -1: lock only when the app is reopened; 0: as soon as it is left; n: after n idle minutes */
  lock_timeout_minutes: number;
  pin_for_delete: boolean;
}

/**
 * The settings a shop that never changed anything has. A screen that has not received the real row
 * yet reads this instead of suspending: an invoice still prints with a currency and a global price,
 * and the real values replace it the moment they land.
 */
export const EMPTY_SETTINGS: AppSettings = {
  user_id: "",
  store_name: "",
  phone: null,
  address: null,
  currency: "ج.م",
  whatsapp_country_code: "20",
  pricing_mode: "global",
  app_pin_hash: null,
  invoice_footer: null,
  logo_path: null,
  rep_name: null,
  rep_phone: null,
  language: "ar",
  currency_code: null,
  lock_timeout_minutes: -1,
  pin_for_delete: false,
};

const INVOICE_TYPE_AR: Record<InvoiceType, string> = {
  cash_sale: "فاتورة نقدية",
  credit_sale: "فاتورة آجل",
  purchase: "فاتورة شراء",
  sale_return: "مرتجع بيع",
  purchase_return: "مرتجع شراء",
};

/** Labels in the active language (read at use time, so language switches apply). */
export const INVOICE_TYPE_LABELS = new Proxy(INVOICE_TYPE_AR, {
  get: (o, k) => (typeof k === "string" && k in o ? t(o[k as InvoiceType]) : undefined),
}) as Record<InvoiceType, string>;

/**
 * What the paper calls the invoice. A purchase has one type in the database, so cash or on account
 * is read from what was paid: paid in full is نقدي, nothing paid is آجل, part of it says so.
 */
export function invoiceTypeLabel(inv: Invoice): string {
  // A type the app does not know still has to print a word, not "undefined", on a customer's paper.
  const base = INVOICE_TYPE_LABELS[inv.invoice_type] || t("فاتورة");
  if (inv.invoice_type !== "purchase") return base;
  const total = Number(inv.total) || 0;
  const paid = Number(inv.paid_amount) || 0;
  // A purchase paid above its total is not a cash purchase: the excess is money on the supplier's
  // account, and calling it «نقدي» told Mena a 4,000 payment against a 308.98 invoice was a cash
  // purchase. Only an exactly-paid purchase is نقدي; anything above it is simply مدفوعة.
  if (total > 0 && paid > total + 0.004) return `${base} ${t("مدفوعة")}`;
  if (total > 0 && paid >= total - 0.004) return `${base} ${t("نقدي")}`;
  if (paid > 0) return `${base} ${t("مدفوع منه")}`;
  return `${base} ${t("آجل")}`;
}

/** What the shelf says about one item: minus on the shelf, nothing on it, low, or nothing to say. */
export type StockAlert = "negative" | "out" | "low" | "unrecorded" | null;

/**
 * The shelf state of one item, said as two different facts.
 *
 * An item is «خلص من المخزون» when nothing is left, and «وصل حد الطلب» when some is left but not
 * above the reorder point. Both used to be one sentence: with a reorder limit of zero, every item
 * that sold out read «وصل حد الطلب» — a restock warning for a limit the merchant never set, which
 * reads as the app inventing a shortage (Mena, 14 December 2026). Zero on the shelf and zero as a
 * limit are different facts and each says its own sentence.
 *
 * An item nobody ever bought is neither: it was never stocked, and counting those made the alert
 * fire for 393 of 401 items and mean nothing.
 */
export function stockAlert(
  p: Pick<Product, "qty" | "min_qty" | "cost_price"> & { stopped_at?: string | null; qty_recorded?: boolean },
): StockAlert {
  // **الصنف المتوقف مش «خلص»**: كان بيتعدّ في تنبيه الرئيسية وفي بلاطة «أصناف منخفضة» وفي `?low=1`،
  // فشركة عندها صنفين متوقفين رصيدهم صفر كانت تقرا «٢ صنف خلص من المخزون» ومفيش تصرف على شاشة
  // المخزون ينزّل العدّاد (١٨ ديسمبر ٢٠٢٦). المتوقف بيطلع من التنبيه، وشارته «متوقف» في الأصناف.
  if (p.stopped_at) return null;
  const qty = Number(p.qty) || 0;
  const min = Number(p.min_qty) || 0;
  /**
   * **السالب مش «خلص»** (٢٦ ديسمبر ٢٠٢٦، بند ٢٧): صنف كميته −٣٨ كان بيتقال عنه «خلص من المخزون»
   * في شاشة الأصناف، وعدّاد الرئيسية بيعدّه في سطر تاني — نفس الصنف بحالتين. السالب حالة لوحدها:
   * **أقل من صفر**، و«خلص» معناها **صفر بالظبط**.
   */
  if (qty < 0) return "negative";
  const stocked = (Number(p.cost_price) || 0) > 0 || qty > 0;
  if (!stocked) return null;
  /**
   * **صفر مش «خلص» لو عمره ما اتسجل له رصيد** (٢٤ ديسمبر ٢٠٢٦، طلب مينا): الأصناف اللي حركتها قليلة
   * بيجيبها كل فترة، فمش بيتابع رصيدها. الرسالة الحمرا بتخوّفه على بضاعة عنده. الفرق بين «إنت خلصت
   * من الصنف» و«إنت مش بتتابع رصيد الصنف ده» — عرض بس، مفيش رقم بيتغيّر، والبيع بيمشي.
   */
  if (qty <= 0) return p.qty_recorded === false ? "unrecorded" : "out";
  return qty <= min ? "low" : null;
}

/** An item that needs attention: either it ran out or it reached its reorder limit. */
export function isLowStock(p: Pick<Product, "qty" | "min_qty" | "cost_price">): boolean {
  return stockAlert(p) !== null;
}

export const isPurchaseSide = (t: InvoiceType) => t === "purchase" || t === "purchase_return";
export const isSaleType = (t: InvoiceType) => t === "cash_sale" || t === "credit_sale";

/**
 * Which list a party belongs to, from a URL segment. A link from an older build (or one typed by
 * hand) may say «supplier» or «customer» in the singular; it used to fall through to customers and
 * answer «لم يتم العثور على الحساب» over a supplier that exists, so both spellings are read.
 */
export function partyKindOf(raw: unknown): "customers" | "suppliers" {
  const v = String(raw ?? "");
  return v === "suppliers" || v === "supplier" ? "suppliers" : "customers";
}


/** A line in the stock log: a count, a hand-typed change, or the opening quantity of an item.
 *  (Named StockLog: local-ledger.ts already has a StockMovement, a different thing.) */
export interface StockLog {
  id: string;
  client_id?: string | null;
  product_id: string;
  warehouse_id?: string | null;
  qty_before: number;
  qty_after: number;
  delta: number;
  /**
   * `invoice` **مش موجود في جدول السيرفر** (الـcheck constraint فيه أربعة بس). الحركات دي بتتعمل
   * على الجهاز من مسار إصلاح المخزون، وعمرها ما بتترفع، والاسترجاع بيتخطاها.
   */
  /**
   * `adjustment` = **حركة تسوية الترحيل** (٢٩ ديسمبر ٢٠٢٦): الفرق بين مجموع الحركات والرقم المخزّن
   * وقت ما السجل اتأسس. بتظهر في الكشف بسببها («فرق قبل الترحيل — بضاعة خرجت من غير فاتورة»)،
   * ومش بتترفع للسيرفر (زي `invoice`).
   */
  kind: "count" | "manual" | "opening" | "import" | "invoice" | "adjustment";
  note: string | null;
  reference: string | null;
  created_by?: string | null;
  created_at: string;
  /** وقت ما الحركة اتنفذت على القاعدة فعلاً (بيختلف عن created_at للحركات الأوفلاين). */
  applied_at?: string | null;
  /** الفاتورة اللي الحركة دي ناتجة عنها (حركات الإصلاح بس — مش بترفع للسيرفر). */
  invoice_id?: string | null;
}
