// التلات حالات للمرتجع بعد ترحيل refund_kind — نفس قاعدة member_cash في القاعدة.
import { memberCash as mc } from "./member-cash-new.mjs";
const now = new Date().toISOString();
function baseDb(returnKind, refundCash = 0) {
  const now = new Date().toISOString();
  const d = {
    company_members: [{ user_id: "u1", company_id: "co" }],
    invoices: [
      { id: "i1", company_id: "co", created_by: "u1", created_at: now, invoice_type: "credit_sale", total: 1000, paid_amount: 300, refund_kind: null },
      { id: "r1", company_id: "co", created_by: "u1", created_at: now, invoice_type: "sale_return", total: 200, paid_amount: 0, refund_kind: returnKind, refund_cash: refundCash },
    ],
    payments: [],
    expenses: [],
    rep_advances: [],
  };
  return d;
}
const cashOf = (d) => mc(d, "u1").cash;

const legacy = cashOf(baseDb(null));
const account = cashOf(baseDb("account"));
const cashRefund = cashOf({ ...baseDb("cash"), payments: [{ company_id: "co", created_by: "u1", party_type: "customer", amount: -200, created_at: new Date().toISOString() }] });

console.log(`\nالمرتجع القديم (refund_kind فاضي): خزنة=${legacy} — المفروض 100 (300 − 200)`);
if (legacy !== 100) { console.log("❌ القديم اتغير عن سلوكه"); process.exitCode = 1; }
console.log(`إشعار دائن: خزنة=${account} — المفروض 300 (الخزنة ما تتلمسش)`);
if (account !== 300) { console.log("❌ الإشعار بيحرك الخزنة"); process.exitCode = 1; }
console.log(`إرجاع كاش: خزنة=${cashRefund} — المفروض 100 (دفعة سالبة ٢٠٠)`);
if (cashRefund !== 100) { console.log("❌ الكاش مش متسجل"); process.exitCode = 1; }
