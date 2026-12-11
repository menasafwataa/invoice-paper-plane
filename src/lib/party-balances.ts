import { voucherEffect } from "./accounting";
import { invoiceEffect } from "./pending";
import type { Invoice, Payment } from "./types";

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

export type BalancePayment = Pick<Payment, "party_type" | "party_id" | "direction" | "amount">;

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

  for (const inv of input.invoices) {
    const partyId = inv.party_id;
    if (!partyId) continue;
    const effect = invoiceEffect(inv);
    if (!effect) continue;
    add(balanceKey(effect.side, partyId), effect.amount);
  }

  for (const pay of input.payments) {
    if (!pay.party_id) continue;
    const side = pay.party_type === "supplier" ? "supplier" : "customer";
    add(balanceKey(side, pay.party_id), voucherEffect(pay.party_type, pay.direction, Number(pay.amount) || 0));
  }

  return map;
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
 * The map the screens print: the server's row wherever the server answered, the device's own sum
 * for anything the server did not list.
 *
 * The server's row is computed inside the database from every invoice and every voucher, so it
 * cannot be short. The device's sum is only as complete as the lists it holds — a phone that has
 * not finished downloading them printed 2,118 for a customer the database had at 3,652, and 11 of
 * 13 wrong parties in one screen were exactly that: documents the phone did not have yet.
 *
 * `serverHasOpening` is false only on a database that has not had `party_balances_full` yet; then
 * the opening balance is added here, once, from the party row — the device map already carries it.
 */
export function serverFirstBalances(
  device: Map<string, number>,
  serverRows: Array<{ party_type: string; party_id: string; balance: number }>,
  openingOf: (partyType: "customer" | "supplier", partyId: string) => number,
  serverHasOpening: boolean,
): Map<string, number> {
  const map = new Map(device);
  for (const row of serverRows) {
    const partyType = row.party_type === "supplier" ? "supplier" : "customer";
    const value = (Number(row.balance) || 0) + (serverHasOpening ? 0 : openingOf(partyType, row.party_id));
    map.set(balanceKey(partyType, row.party_id), Math.round(value * 100) / 100);
  }
  return map;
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
