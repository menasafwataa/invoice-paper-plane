#!/usr/bin/env node
/**
 * **خطة الـbackfill بالأرقام — من غير ما تنفّذ حاجة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * بتقرا نسخة احتياطية من البرنامج (ملف JSON فيه invoices · payments · customers · suppliers) وبتقول:
 *   • كام فاتورة هيتكتب عليها بلوك الحساب (اللي ليها طرف)، وكام واحدة لأ (بتفضل تتحسب لحظيًا).
 *   • كام طرف هيتخزن رصيده.
 *   • الفرق بين الحساب **لحظيًا** (زي ما الشاشة بتحسبه النهارده، بمستند واحد لكل رقم) والحساب
 *     **لو اتخزن** (مجموع كل صف زي ما هو) — لكل طرف، وأكبر فرق، والمجموع.
 *   • كام فاتورة «حسابها السابق» هيختلف بين الطريقتين (دي اللي مينا لازم يشوفها قبل أي كتابة).
 *   • كام رقم فاتورة هيتغيّر: **صفر** — الخطة ما بتمسش أي رقم.
 *
 * الاستعمال:
 *   node scripts/stored-balance-backfill-plan.mjs /path/to/backup.json
 *
 * مفيش كتابة ولا تعديل على أي ملف: السكربت بيقرا ويطبع بس.
 */
import { readFileSync } from "node:fs";

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n) => Math.round(n * 100) / 100;
const tail = (number) => {
  const m = String(number ?? "").match(/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
};
const time = (iso) => {
  const t = new Date(String(iso ?? "")).getTime();
  return Number.isFinite(t) ? t : 0;
};
const isReturn = (t) => t === "sale_return" || t === "purchase_return";

/** أثر الفاتورة على حساب طرفها — نفس قاعدة التطبيق. */
function invoiceEffect(inv) {
  const total = num(inv.total);
  if (isReturn(inv.invoice_type)) return r2(-total + Math.max(num(inv.refund_cash), 0));
  return r2(total - num(inv.paid_amount));
}

/** أثر السند: قبض العميل بيقلّل اللي عليه، ودفع للمورد بيقلّل اللي له. */
function voucherEffect(p) {
  const amount = num(p.amount);
  const dir = p.direction ?? (p.party_type === "customer" ? "in" : "out");
  const normal = p.party_type === "customer" ? "in" : "out";
  return r2(dir === normal ? -amount : amount);
}

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/stored-balance-backfill-plan.mjs /path/to/backup.json");
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, "utf8"));
const backup = raw.data && !raw.invoices ? raw.data : raw;
const invoices = Array.isArray(backup.invoices) ? backup.invoices : [];
const payments = Array.isArray(backup.payments) ? backup.payments : [];
const parties = [...(backup.customers ?? []), ...(backup.suppliers ?? [])];

/** مستند واحد = حركة واحدة: المفتاح نوع + رقم، والسندات بالمعرّف (نفس `invoiceBalance`). */
function uniqueInvoices(list) {
  const seen = new Set();
  const out = [];
  for (const inv of list) {
    const key = inv.number ? `${inv.invoice_type}|${inv.number}` : `id|${inv.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(inv);
  }
  return out;
}

const order = (a, b) => {
  const ta = time(a.created_at);
  const tb = time(b.created_at);
  if (ta !== tb) return ta - tb;
  const na = tail(a.number);
  const nb = tail(b.number);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  return String(a.id) < String(b.id) ? -1 : 1;
};

const byParty = new Map();
for (const inv of invoices) {
  const id = inv.party_id ?? null;
  if (!id) continue;
  if (!byParty.has(id)) byParty.set(id, []);
  byParty.get(id).push(inv);
}

let writtenInvoices = 0;
let differingPrevious = 0;
let biggestDiff = 0;
let totalAbsDiff = 0;
let partiesWithBalance = 0;
let partiesDifferent = 0;
const rows = [];

for (const [partyId, list] of byParty) {
  const party = parties.find((p) => p.id === partyId) ?? null;
  const opening = num(party?.opening_balance);
  const unique = uniqueInvoices(list).sort(order);
  const hisPayments = payments.filter((p) => p.party_id === partyId);

  // الحساب لحظيًا: فاتورة واحدة لكل رقم، بالترتيب.
  let live = opening;
  const liveBefore = new Map();
  for (const inv of unique) {
    liveBefore.set(inv.id, r2(live));
    live = r2(live + invoiceEffect(inv));
  }
  const vouchersBefore = hisPayments.reduce((sum, p) => sum + voucherEffect(p), 0);
  const liveBalance = r2(live + vouchersBefore);

  // الحساب لو اتخزن: كل صف بيتحسب (بما فيهم المكرر بالرقم).
  let stored = opening;
  const storedBefore = new Map();
  for (const inv of [...list].sort(order)) {
    storedBefore.set(inv.id, r2(stored));
    stored = r2(stored + invoiceEffect(inv));
  }
  const storedBalance = r2(stored + vouchersBefore);

  const diff = r2(storedBalance - liveBalance);
  if (Math.abs(diff) > 0.004) {
    partiesDifferent += 1;
    totalAbsDiff = r2(totalAbsDiff + Math.abs(diff));
    biggestDiff = Math.max(biggestDiff, Math.abs(diff));
  }
  const changed = unique.filter((inv) => Math.abs((liveBefore.get(inv.id) ?? 0) - (storedBefore.get(inv.id) ?? 0)) > 0.004).length;
  differingPrevious += changed;
  writtenInvoices += unique.length;
  partiesWithBalance += 1;
  rows.push({ partyId, invoices: unique.length, liveBalance, storedBalance, diff, changed });
}

rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

const plan = {
  source: file,
  invoices: invoices.length,
  invoicesWithoutParty: invoices.filter((i) => !i.party_id).length,
  invoicesToWrite: writtenInvoices,
  invoicesThatStayLive: invoices.filter((i) => !i.party_id).length,
  partiesToStore: partiesWithBalance,
  partiesWhereStoredDiffersFromLive: partiesDifferent,
  invoicesWherePreviousWouldDiffer: differingPrevious,
  biggestPartyDifference: r2(biggestDiff),
  totalAbsoluteDifference: r2(totalAbsDiff),
  invoiceNumbersThatChange: 0,
  note: "الخطة ما بتمسش أي رقم فاتورة، وما بتكتبش على أي فاتورة مالهاش طرف. الأرقام دي محسوبة من النسخة الاحتياطية اللي اتمررت.",
  worstParties: rows.slice(0, 10),
};

console.log(JSON.stringify(plan, null, 2));
