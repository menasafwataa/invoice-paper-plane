import { voucherEffect } from "./accounting";

/**
 * **أثر تعديل سند على رصيد طرفه — بالفرق، مش بالجمع** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الطابور بيحمل `payment_update` كـ**باتش** (المبلغ الجديد)، والصف القديم في القاعدة. الرصيد الصح
 * إننا نغيّر أثر الصف من القديم للجديد — **مرة واحدة**. الجمع بدل الفرق هو اللي بيعمل رقمين غلط:
 * لو ما حسبناهوش يبقى الرصيد القديم (١٢٤٬٤٦٢٫٣٦)، ولو حسبناه مرتين يبقى أقل من الصح (١٢٢٬٢٩٣٫٧٢).
 * الصح: ١٢٣٬٣٧٨٫٠٠.
 */
export interface StoredVoucher {
  party_type?: string | null;
  direction?: string | null;
  amount?: number | null;
}

export function paymentUpdateDelta(
  stored: StoredVoucher | null | undefined,
  patch: { amount?: number | null; direction?: string | null; party_type?: string | null } | null | undefined,
): number {
  if (!stored) return 0;
  const partyType = String(stored.party_type ?? "");
  const before = voucherEffect(
    partyType as never,
    (stored.direction as never) ?? null,
    Number(stored.amount) || 0,
  );
  const p = patch ?? {};
  const after = voucherEffect(
    (p.party_type ?? partyType) as never,
    (p.direction !== undefined ? p.direction : stored.direction) as never,
    p.amount !== undefined && p.amount !== null ? Number(p.amount) || 0 : Number(stored.amount) || 0,
  );
  return after - before;
}

/** أثر حذف سند موجود = عكس أثره. */
export function paymentDeleteDelta(stored: StoredVoucher | null | undefined): number {
  if (!stored) return 0;
  return -voucherEffect(
    String(stored.party_type ?? "") as never,
    (stored.direction as never) ?? null,
    Number(stored.amount) || 0,
  );
}
