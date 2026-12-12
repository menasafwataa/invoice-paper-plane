/**
 * نقل حرفي لمعادلة public.member_cash() — supabase/migrations/20261206190000_member_cash.sql
 *
 * المراجع سطر بسطر (الملف: 20261206190000_member_cash.sql):
 *   - inv  (سطر ٢٨–٣٩): لكل فاتورة أنشأها العضو
 *       نقدي/آجل  → + paid_amount            (سطر ٣١)
 *       مرتجع بيع → − total                  (سطر ٣٢)
 *       غير كده   → 0                        (سطر ٣٣)
 *   - pay  (سطر ٤١–٤٧): سندات العملاء → + amount   (سطر ٤٣، مقيّدة بـ party_type='customer' سطر ٤٦)
 *   - exp  (سطر ٤٩–٥٥): المصاريف → + amount       (سطر ٥١)
 *   - adv  (سطر ٥٧–٦٤): العهدة → give = +، تسوية = −  (سطر ٦١)
 *   - الناتج (سطر ٦٦–٧٨): cash_sales, collected, spent, handed لكل عضو.
 *
 * الكاش اللي المفروض يكون مع المندوب (نفس cashOf في custody.tsx):
 *   (cash_sales + collected) − spent − handed
 *
 * أي تغيير في الدالة في الـSQL لازم يتنقل هنا، وإلا الرقم هنا يبقى كذبة.
 */
export function memberCash(db, memberId, day = null) {
  const sameDay = (iso) =>
    day === null || new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === day;

  let cashSales = 0;
  for (const i of db.invoices) {
    if (i.created_by !== memberId || !sameDay(i.created_at)) continue;
    if (i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale") cashSales += Number(i.paid_amount) || 0;
    // بعد ترحيل refund_kind: القديم (فاضي) زي الأول، والجديد ما بيلمسش الخزنة هنا.
    else if (i.invoice_type === "sale_return" && !i.refund_kind) cashSales -= Number(i.total) || 0;
  }

  let collected = 0;
  for (const p of db.payments) {
    if (p.created_by !== memberId || p.party_type !== "customer" || !sameDay(p.created_at)) continue;
    collected += Number(p.amount) || 0;
  }

  let spent = 0;
  for (const e of db.expenses ?? []) {
    if (e.created_by !== memberId || !sameDay(e.created_at)) continue;
    spent += Number(e.amount) || 0;
  }

  let handed = 0;
  for (const a of db.rep_advances ?? []) {
    if (a.member_id !== memberId || !sameDay(a.created_at)) continue;
    handed += a.kind === "give" ? Number(a.amount) || 0 : -(Number(a.amount) || 0);
  }

  const r2 = (n) => Math.round(n * 100) / 100;
  const row = { member_id: memberId, cash_sales: r2(cashSales), collected: r2(collected), spent: r2(spent), handed: r2(handed) };
  return { ...row, cash: r2(row.cash_sales + row.collected - row.spent - row.handed) };
}

/** نسخة member_cash بعد ترحيل 20261212120000_return_refund_kind.sql. */
/** الرصيد اللي على الطرف من نفس المستندات (نفس party_balances_full: total − paid، والسندات بإشارتها). */
export function partyBalance(db, partyId, opening = 0) {
  let b = Number(opening) || 0;
  for (const i of db.invoices) {
    if (i.party_id !== partyId) continue;
    if (i.invoice_type === "credit_sale" || i.invoice_type === "cash_sale") b += Number(i.total) - Number(i.paid_amount);
    else if (i.invoice_type === "sale_return") b -= Number(i.total);
    else if (i.invoice_type === "purchase") b += Number(i.total) - Number(i.paid_amount);
    else if (i.invoice_type === "purchase_return") b -= Number(i.total);
  }
  for (const p of db.payments) {
    if (p.party_id !== partyId) continue;
    const normal = p.party_type === "supplier" ? "out" : "in";
    const dir = p.direction ?? normal;
    b += dir === normal ? -Number(p.amount) : Number(p.amount);
  }
  return Math.round(b * 100) / 100;
}
