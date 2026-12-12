import { memberCash, partyBalance } from "./member-cash.mjs";

const UID = "u-e2e", CO = "co", NOW = new Date().toISOString();
const base = { company_id: CO, created_by: UID, user_id: UID, created_at: NOW };
const mk = () => ({ invoices: [], payments: [], expenses: [], rep_advances: [] });
let fails = 0;
const check = (name, got, want) => {
  const ok = Math.abs(got - want) < 0.005;
  if (!ok) fails++;
  console.log(`${ok ? "✓" : "✗"} ${name}: ${got} (المتوقع ${want})`);
};

// ١) عربون ٣٠٠ على فاتورة ١٠٠٠ — من غير أي سند
const a = mk();
a.invoices.push({ ...base, id: "i1", invoice_type: "credit_sale", party_id: "c1", total: 1000, paid_amount: 300 });
let c = memberCash(a, UID);
console.log("١) عربون ٣٠٠:");
check("  مبيعات نقدية", c.cash_sales, 300);
check("  تحصيلات", c.collected, 0);
check("  الكاش مع المندوب", c.cash, 300);
check("  رصيد العميل", partyBalance(a, "c1"), 700);

// ٢) نفس الفاتورة + مرتجع جزئي ٢٠٠
const b = mk();
b.invoices.push(
  { ...base, id: "i1", invoice_type: "credit_sale", party_id: "c1", total: 1000, paid_amount: 300 },
  { ...base, id: "r1", invoice_type: "sale_return", party_id: "c1", total: 200, paid_amount: 0 },
);
c = memberCash(b, UID);
console.log("٢) + مرتجع ٢٠٠:");
check("  مبيعات نقدية", c.cash_sales, 100);
check("  الكاش مع المندوب", c.cash, 100);
check("  رصيد العميل", partyBalance(b, "c1"), 500);

// ٣) فاتورة مدفوعة بالكامل ١٠٠٠ + سند تحصيل ٤٠٠ على حساب قديم
const d = mk();
d.invoices.push({ ...base, id: "i1", invoice_type: "cash_sale", party_id: "c1", total: 1000, paid_amount: 1000 });
d.payments.push({ ...base, id: "p1", party_type: "customer", party_id: "c1", amount: 400, direction: "in" });
c = memberCash(d, UID);
console.log("٣) فاتورة مدفوعة بالكامل + سند ٤٠٠:");
check("  مبيعات نقدية", c.cash_sales, 1000);
check("  تحصيلات", c.collected, 400);
check("  الكاش مع المندوب", c.cash, 1400);
check("  رصيد العميل (دفع زيادة ٤٠٠)", partyBalance(d, "c1"), -400);

// ٤) مصاريف وعهدة مسلَّمة بتقلل الكاش
const e = mk();
e.invoices.push({ ...base, id: "i1", invoice_type: "credit_sale", party_id: "c1", total: 1000, paid_amount: 800 });
e.expenses.push({ ...base, id: "x1", amount: 150 });
e.rep_advances.push({ ...base, id: "adv1", member_id: UID, kind: "give", amount: 200 });
c = memberCash(e, UID);
console.log("٤) عربون ٨٠٠ − مصاريف ١٥٠ − تسليم ٢٠٠:");
check("  الكاش مع المندوب", c.cash, 450);

console.log(fails === 0 ? "كل السيناريوهات متوازنة" : `${fails} سيناريو مش متوازن`);
process.exit(fails === 0 ? 0 : 1);
