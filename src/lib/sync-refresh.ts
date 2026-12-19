import type { QueryClient } from "@tanstack/react-query";
import type { WriteOp } from "./write-queue";

/**
 * P56: what a landed queued write actually changes — and nothing else.
 *
 * The pass over the queue used to end in `invalidateQueries()` with no keys: every list the app
 * holds was marked old and read again. On Mena's account that is 10667 invoices for one voucher,
 * on a phone, while he is standing in a shop. The lists are the device's own copy and the screens
 * read them from there; what a landed write really moves is the list it belongs to and the figures
 * the server owns (balances, stock, the activity log).
 *
 * The invoice history is deliberately not in this table. A saved invoice is put on the screens by
 * `rememberInvoice`/`adoptSavedInvoice` the moment the server answers, and the rows that follow it
 * are the bounded ones (`invoices_recent`, `invoices_page`, `invoices_lines_since`). Pulling the
 * whole history back to show one row is exactly the heaviness this patch is about.
 */
const KEYS: Record<WriteOp["op"], readonly string[]> = {
  // Money: the voucher itself, the party's own history, and the figures the server owns.
  payment: ["payments", "party_payments", "party_balances", "party_aging", "home_summary", "doc_counts", "activity_log", "notifications", "member_cash"],
  payment_update: ["payments", "party_payments", "party_balances", "party_aging", "home_summary", "doc_counts", "activity_log", "notifications", "member_cash"],
  payment_delete: ["payments", "party_payments", "party_balances", "party_aging", "home_summary", "doc_counts", "activity_log", "notifications", "member_cash"],
  // Expenses move the rep's cash in hand and the activity log.
  expense: ["expenses", "activity_log", "member_cash"],
  expense_update: ["expenses", "activity_log", "member_cash"],
  expense_delete: ["expenses", "activity_log", "member_cash"],
  advance: ["advances", "member_cash"],
  cheque: ["cheques"],
  cheque_update: ["cheques"],
  cheque_delete: ["cheques"],
  // Clearing or bouncing a cheque writes a voucher too: the same figures move as a receipt.
  cheque_collect: ["cheques", "payments", "party_payments", "party_balances", "party_aging", "home_summary", "member_cash"],
  cheque_return: ["cheques", "payments", "party_payments", "party_balances", "party_aging", "home_summary", "member_cash"],
  quotation: ["quotations"],
  quotation_delete: ["quotations"],
  order: ["orders"],
  order_delete: ["orders"],
  order_cancel: ["orders"],
  visit: ["visits"],
  promotion: ["promotions"],
  promotion_delete: ["promotions"],
  // Items, their categories and their prices.
  product: ["products", "product_categories"],
  product_delete: ["products", "product_categories"],
  product_stop: ["products"],
  product_categories: ["products", "product_categories"],
  category: ["product_categories", "products"],
  category_delete: ["product_categories", "products"],
  sale_prices: ["products", "price_list_prices"],
  price_list: ["price_lists", "price_list_prices"],
  price_list_delete: ["price_lists", "price_list_prices"],
  price_list_default: ["price_lists"],
  list_price: ["price_list_prices"],
  // Stock.
  stock_movement: ["stock_movements", "products", "product_stock"],
  stock_count: ["stock_movements", "products", "product_stock"],
  transfer: ["stock_transfers", "product_stock", "products"],
  warehouse: ["warehouses", "product_stock"],
  warehouse_delete: ["warehouses", "product_stock"],
  // Parties.
  party: ["customers", "suppliers", "party_balances", "party_aging"],
  party_delete: ["customers", "suppliers", "party_balances", "party_aging"],
  // A deleted invoice takes its stock back and leaves the customer's balance different.
  invoice_delete: ["invoices", "invoices_full", "party_balances", "party_aging", "home_summary", "products", "product_stock", "activity_log", "doc_counts"],
  // The company and its people.
  company_name: ["team"],
  member_role: ["team"],
  member_remove: ["team"],
  logo: ["settings"],
  logo_remove: ["settings"],
  notify_thresholds: ["settings"],
  target: ["targets"],
  // An import touches every list it carries, once, and only when one is actually taken.
  sheet_import: ["customers", "suppliers", "products", "product_categories", "party_balances", "party_aging", "home_summary"],
};

/** Every list the given landed writes can change, without repeats. */
export function keysForOps(ops: ReadonlyArray<WriteOp["op"]>): string[] {
  const out: string[] = [];
  for (const op of ops) {
    for (const key of KEYS[op] ?? []) if (!out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Marks the lists those writes changed as old, so the next screen to open reads them again.
 *
 * `invalidateQueries` re-runs what is on screen; a list that is not on screen keeps its copy until
 * something opens it — which is what keeps the device copy the source the screens read.
 */
/**
 * الأرقام اللي السيرفر وحده عارفها، واللي قراءتها رخيصة: أرصدة الأطراف، أعمارها، وعدّاد المستندات.
 *
 * `invalidateQueries` بتعلّم القايمة «قديمة» وخلاص؛ اللي مش على الشاشة بيفضل بنسخته القديمة لحد ما
 * حاجة تفتحه. والعدّاد بالذات هو اللي بيقول «فيه كام لسه ما نزلش» — فلو فضل قديم، الشاشة تقول
 * «فيه ٠» والجهاز ناقصه مستند (بلاغ المراجعة، ٢٠ ديسمبر). دي قراءة عدّاد/دالة واحدة لكل واحدة،
 * مش تنزيل قايمة.
 */
const FIGURE_KEYS: readonly string[] = ["party_balances", "party_aging", "doc_counts"];

export function refreshLandedWrites(qc: QueryClient, ops: ReadonlyArray<WriteOp["op"]>): void {
  const keys = keysForOps(ops);
  for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
  for (const key of keys) {
    if (!FIGURE_KEYS.includes(key)) continue;
    void qc.refetchQueries({ queryKey: [key], type: "all" }).catch(() => undefined);
  }
}
