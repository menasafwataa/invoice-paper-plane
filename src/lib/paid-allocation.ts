import type { Invoice, Payment } from "./types";

/**
 * **توزيع مدفوعات الطرف على فواتيره — وقت العرض بس** (٢٩ ديسمبر ٢٠٢٦، قرار الأب).
 *
 * المشكلة المقيسة على بيانات مينا: **٣٬٩٢٣ سند من ٣٬٩٢٤ بلا `invoice_id`**، فسطر «الباقي» على
 * الفاتورة بيقرا كأن محدش دفع. شنودة ادور: ١٦٠ فاتورة من ١٦٤ مدفوعة، والبرنامج يقول باقي
 * **١٦٥٬٥٧٤** وهو دافع.
 *
 * القاعدة هنا:
 *  ١. السند المربوط بفاتورة (`invoice_id`) بيروح لفاتورته — زي ما هو.
 *  ٢. السند غير المربوط بيتوزّع **بالأقدم أولاً** على فواتير نفس الطرف اللي عليها دين، وبس في
 *     حدود الباقي.
 *  ٣. **صفر كتابة**: الخريطة بتتحسب في الرام للعرض، و`invoice_id` ما بيتغيّرش، ورصيد الطرف
 *     ما بيتغيّرش (السند بيتعدّ مرة واحدة زي دلوقتي).
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** الفواتير اللي بتخلق دين على الطرف — السند بيسدّها هي بس. */
const isDebt = (ty: string | null | undefined): boolean => ty === "credit_sale" || ty === "purchase";

/**
 * الخريطة: معرّف الفاتورة → المبلغ المدفوع عليها (مربوط + موزّع).
 * الفواتير اللي عليها صفر مش بتتحط في الخريطة.
 */
export function allocatePaidToInvoices(
  invoices: readonly Invoice[],
  vouchers: readonly Payment[],
): Map<string, number> {
  const out = new Map<string, number>();
  const byId = new Map<string, Invoice>();
  for (const inv of invoices) if (inv?.id) byId.set(String(inv.id), inv);

  // ١) المربوط بالمعرّف بيتحسب في مكانه (`linkedPaidToInvoice`) — هنا الحوض = غير المربوط بس.
  let pool = 0;
  for (const v of vouchers) {
    const amount = Number(v.amount) || 0;
    if (!amount) continue;
    const target = (v as { invoice_id?: string | null }).invoice_id;
    if (target && byId.has(String(target))) continue;
    pool = round2(pool + amount);
  }

  // ٢) غير المربوط: الأقدم أولاً، على فواتير نفس الطرف اللي عليها دين، وفي حدود الباقي بعد
  //    المدفوع على الفاتورة نفسها. المربوط بالمعرّف ما بينقصش من الحوض هنا (اتحسب فوق).
  const debts = invoices
    .filter((i) => isDebt(i.invoice_type) && i.id)
    .slice()
    .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  for (const inv of debts) {
    const id = String(inv.id);
    const total = Number(inv.total) || 0;
    const own = Number(inv.paid_amount) || 0;
    const need = round2(Math.max(0, total - own));
    if (need <= 0.004) continue;
    if (pool <= 0.004) break;
    const take = Math.min(pool, need);
    out.set(id, round2((out.get(id) ?? 0) + take));
    pool = round2(pool - take);
  }
  return out;
}

/**
 * نفس التوزيع لكن لقايمة فيها **كل** الأطراف (قايمة الفواتير والتقارير): بيقسّم بالمفتاح على
 * `party_id` وبعدها بينادي الدالة الواحدة لكل طرف — رقم واحد، نفس القاعدة.
 */
export function allocatePaidToInvoicesAll(
  invoices: readonly Invoice[],
  vouchers: readonly Payment[],
): Map<string, number> {
  const byParty = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    const pid = String(inv?.party_id ?? "");
    if (!pid) continue;
    const list = byParty.get(pid);
    if (list) list.push(inv);
    else byParty.set(pid, [inv]);
  }
  const payByParty = new Map<string, Payment[]>();
  for (const v of vouchers) {
    const pid = String(v?.party_id ?? "");
    if (!pid) continue;
    const list = payByParty.get(pid);
    if (list) list.push(v);
    else payByParty.set(pid, [v]);
  }
  const out = new Map<string, number>();
  for (const [pid, list] of byParty) {
    for (const [id, amount] of allocatePaidToInvoices(list, payByParty.get(pid) ?? [])) out.set(id, amount);
  }
  return out;
}
