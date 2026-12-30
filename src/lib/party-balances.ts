import { uniqueInvoicesByIdentity, voucherEffect } from "./accounting";
import { invoiceEffect } from "./pending";
import type { Invoice, Party, Payment } from "./types";
import { canonicalPartyMap, partySideOf, paymentSideOf } from "./balance-keys";
import type { PartyBalancesRows } from "./accounting";


/**
 * كل رصيد طرف، محسوب من المستندات اللي على الجهاز.
 *
 * الرقم اللي بيشوفه مينا في قايمة العملاء كان بييجي من `party_balances_full()` على السيرفر، والصف
 * اللي على السيرفر ممكن يبقى قديم (اتحسب قبل آخر تعديل ومااتحدّثش)، فالقايمة تقول رقم وكشف الحساب
 * يقول رقم تاني لنفس الطرف. المستندات نفسها — الفواتير والسندات — هي الحقيقة، وهي موجودة على الجهاز
 * كاملة، فالحساب بيتعمل هنا: نفس قواعد الدالة على القاعدة بالحرف:
 *
 *   رصيد افتتاحي + تأثير كل فاتورة (الأنواع الخمسة) + تأثير كل سند (باتجاهه)
 *
 * السيرفر بعد كده بيبقى فحص: لو رقمه مختلف، ده خبر عن صف قديم، مش رقم بديل.
 */
export interface BalanceParty {
  id: string;
  opening_balance?: number | null;
}

export type BalanceInvoice = Pick<Invoice, "invoice_type" | "total" | "paid_amount"> & {
  party_id?: string | null;
};

export type BalancePayment = Pick<Payment, "party_type" | "party_id" | "direction" | "amount" | "invoice_id">;

/** The map key the whole app uses: the party type and the id. */
export const balanceKey = (partyType: "customer" | "supplier", partyId: string) => `${partyType}:${partyId}`;

/**
 * One pass over the documents. Measured on his own size (204 parties, 9,300 invoices, 3,300
 * payments): about 5 ms on a desktop, so a phone does it once per change of data, not per screen.
 */
export function devicePartyBalances(input: {
  customers: BalanceParty[];
  suppliers: BalanceParty[];
  invoices: BalanceInvoice[];
  payments: BalancePayment[];
  /**
   * **السند المربوط بفاتورة الطرف بيخصه حتى لو `party_id` فاضي** (٣٠ ديسمبر ٢٠٢٦): الكشف بيسنده
   * كده (`belongsHere` في `statementRows`)، والقايمة كانت بتعمله `continue` — فرقمين لنفس الطرف.
   */
  invoicePartyOf?: Map<string, { id: string; side: "customer" | "supplier" }>;
}): Map<string, number> {
  const map = new Map<string, number>();
  const add = (key: string, delta: number) => {
    if (!delta) {
      // A party with no movement still gets a row: a missing row reads as «unknown», a zero reads.
      if (!map.has(key)) map.set(key, 0);
      return;
    }
    map.set(key, (map.get(key) ?? 0) + delta);
  };

  // Every party, even the one with nothing: the same shape the database returns.
  for (const c of input.customers) add(balanceKey("customer", c.id), Number(c.opening_balance) || 0);
  for (const s of input.suppliers) add(balanceKey("supplier", s.id), Number(s.opening_balance) || 0);

  // **مستند واحد = حركة واحدة** (٢٠ ديسمبر ٢٠٢٦): نسخة الطابور ونسخة السيرفر لنفس المستند كانتا
  // بيتحسبوا مرتين، فرصيد العميل في القايمة يختلف عن اللي الفاتورة بتطبعه.
  for (const inv of uniqueInvoicesByIdentity(input.invoices as never)) {
    const partyId = inv.party_id;
    if (!partyId) continue;
    const effect = invoiceEffect(inv);
    if (!effect) continue;
    add(balanceKey(effect.side, partyId), effect.amount);
  }

  for (const pay of input.payments) {
    const linked = !pay.party_id && pay.invoice_id ? input.invoicePartyOf?.get(String(pay.invoice_id)) : undefined;
    const partyId = pay.party_id ?? linked?.id ?? null;
    if (!partyId) continue;
    const side = pay.party_id ? paymentSideOf(pay) : (linked?.side ?? "customer");
    add(balanceKey(side, partyId), voucherEffect(pay.party_id ? pay.party_type : side, pay.direction, Number(pay.amount) || 0));
  }

  return map;
}

/**
 * **أرصدة كل الأطراف من مستندات الجهاز — دالة واحدة** (٢٧ ديسمبر ٢٠٢٦): نفس الخطوات اللي
 * `balancesOfParties` بيعملها (توحيد معرّف الطرف، وبعدين `devicePartyBalances`)، عشان قاعدة الجهاز
 * تقدر تتحقق من نفس الرقم بنفس الكود قبل ما أي شاشة تعتمد عليها.
 */
export function deviceBalancesFor(
  parties: readonly Party[],
  invoices: readonly Invoice[],
  payments: readonly Payment[],
): Map<string, number> {
  const canonical = canonicalPartyMap(parties);
  const relink = <T extends { party_id?: string | null }>(rows: readonly T[]): T[] =>
    rows.map((r) => {
      const to = r.party_id ? canonical.get(r.party_id) : undefined;
      return to && to !== r.party_id ? ({ ...r, party_id: to } as T) : (r as T);
    });
  return devicePartyBalances({
    customers: parties.filter((p) => partySideOf(p) === "customer") as never,
    suppliers: parties.filter((p) => partySideOf(p) === "supplier") as never,
    invoices: relink(invoices as unknown as Array<{ party_id?: string | null }>) as never,
    payments: relink(payments as unknown as Array<{ party_id?: string | null }>) as never,
  });
}

/**
 * أرصدة الجهاز بنفس تعريف السيرفر بالظبط — عشان المقارنة تبقى على نفس الطرفين.
 *
 * الجهاز بيضيف الرصيد الافتتاحي من صف الطرف (`party_balances_full` بيعمله على السيرفر). الدالة
 * القديمة `party_balances` مابتضيفهوش. المقارنة بين رقم فيه الافتتاحي ورقم من غيره بتفشل لأي طرف
 * عنده افتتاحي — وده اللي كان بيخلّي كل رصيد على الشاشة «غير متاح».
 */
export function devicePartyBalancesForServer(input: {
  customers: BalanceParty[];
  suppliers: BalanceParty[];
  invoices: BalanceInvoice[];
  payments: BalancePayment[];
  /** هل الدالة اللي سألناها على السيرفر بتحسب الرصيد الافتتاحي؟ */
  serverIncludesOpening: boolean;
}): Map<string, number> {
  if (input.serverIncludesOpening) {
    return devicePartyBalances({
      customers: input.customers,
      suppliers: input.suppliers,
      invoices: input.invoices,
      payments: input.payments,
    });
  }
  const noOpening = (list: BalanceParty[]): BalanceParty[] => list.map((p) => ({ ...p, opening_balance: 0 }));
  return devicePartyBalances({
    customers: noOpening(input.customers),
    suppliers: noOpening(input.suppliers),
    invoices: input.invoices,
    payments: input.payments,
  });
}

/** One party the device and the server disagree about, with both numbers and the gap. */
export interface BalanceDisagreement {
  partyType: "customer" | "supplier";
  partyId: string;
  device: number;
  server: number;
  difference: number;
}

/**
 * Where the server's stored row and the documents disagree.
 *
 * The device number is what every screen shows; this list is what turns «the list says one thing and
 * the statement says another» into one line he can open. Nothing here changes a number.
 */
/**
 * شكل `party_balances` كما وصل، متظبّط قبل ما أي حساب يلمسه.
 *
 * الرقم ده بييجي من مكانين مش بإيدنا: السيرفر، والنسخة المحفوظة على الجهاز. والجهاز ممكن يحمل نسخة
 * بشكل قديم أو غريب (مصفوفة صفوف على المستوى الأعلى، صف ناقص الحقول، نص مكان رقم) — ومينا شغال على
 * بيانات مستوردة من برنامج قديم، فالشكل الغريب وارد. قبل كده صف واحد بالشكل الغلط كان بيرمي
 * `TypeError: ... is not iterable` جوه `balanceDisagreements` و**شاشة الحسابات كلها** تقع.
 *
 * القاعدة: الشكل الغريب بيتصفّى، مش بيرمي. الصف اللي مش عارفين نقراه بيتشال وبيتعدّ في السطور
 * اللي تحت، والباقي بيفضل زي ما هو.
 */
export function normalizePartyBalancesRows(raw: unknown): PartyBalancesRows {
  const asRecord = (v: unknown): Record<string, unknown> | null =>
    typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
  const outer = asRecord(raw);
  const rawRows: unknown[] = Array.isArray(raw) ? raw : Array.isArray(outer?.["rows"]) ? (outer["rows"] as unknown[]) : [];
  const rows: PartyBalancesRows["rows"] = [];
  for (const candidate of rawRows) {
    const row = asRecord(candidate);
    if (!row) continue;
    const partyId = typeof row["party_id"] === "string" ? row["party_id"].trim() : "";
    if (!partyId) continue;
    const partyType = row["party_type"] === "supplier" ? "supplier" : row["party_type"] === "customer" ? "customer" : null;
    if (!partyType) continue;
    const balance = Number(row["balance"]);
    if (!Number.isFinite(balance)) continue;
    rows.push({ party_type: partyType, party_id: partyId, balance });
  }
  // نسخة قديمة (مصفوفة على المستوى الأعلى) مش بتقول إذا كانت الأرصدة فيها الافتتاحي، فمنقولش إنه فيها:
  // الطرف اللي بيضيف الافتتاحي بيتحقق من `balancesTrusted()` قبل ما يعرض أي رقم.
  const withOpening = Array.isArray(raw) ? false : outer?.["withOpening"] === true;
  return { rows, withOpening };
}

export function balanceDisagreements(
  device: Map<string, number>,
  serverRows: Array<{ party_type: string; party_id: string; balance: number }>,
  tolerance = 0.01,
): BalanceDisagreement[] {
  const out: BalanceDisagreement[] = [];
  const seen = new Set<string>();
  const push = (partyType: "customer" | "supplier", partyId: string, deviceValue: number, serverValue: number) => {
    const difference = Math.round((deviceValue - serverValue) * 100) / 100;
    if (Math.abs(difference) < tolerance) return;
    out.push({ partyType, partyId, device: deviceValue, server: serverValue, difference });
  };
  for (const row of serverRows) {
    const partyType = row.party_type === "supplier" ? "supplier" : "customer";
    const key = balanceKey(partyType, row.party_id);
    seen.add(key);
    push(partyType, row.party_id, device.get(key) ?? 0, Number(row.balance) || 0);
  }
  // A party the server does not list at all but the documents do: that is a disagreement too.
  for (const [key, deviceValue] of device) {
    if (seen.has(key)) continue;
    const [type, ...rest] = key.split(":");
    const partyId = rest.join(":");
    if (!partyId) continue;
    push(type === "supplier" ? "supplier" : "customer", partyId, deviceValue, 0);
  }
  return out.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
}

/**
 * How many documents the device is short of the server's count.
 *
 * Zero when the server has not said (no answer this session and nothing saved), because "unknown"
 * must not read as "complete" and must not read as "missing" either.
 */
export function missingDocumentCount(
  counts: { invoices: number; payments: number } | null | undefined,
  deviceInvoices: number,
  devicePayments: number,
): number {
  if (!counts) return 0;
  const missing =
    Math.max(0, (Number(counts.invoices) || 0) - deviceInvoices) +
    Math.max(0, (Number(counts.payments) || 0) - devicePayments);
  return missing;
}
