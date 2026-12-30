import { balanceKey, deviceBalancesFor } from "./party-balances";
import type { Invoice, Party, Payment } from "./types";

/**
 * **«العملاء اللي عليهم فلوس»** (٢٩ ديسمبر ٢٠٢٦، طلب مينا).
 *
 * الرقم من **مستندات الجهاز** بنفس دالة كشف الحساب (`deviceBalancesFor`: نفس توحيد معرّف الطرف
 * ونفس حساب أثر السند)، مش من رقم مخزّن على صف الطرف. السبب مقيس: التصدير فيه مستندات معلّقة،
 * والحساب منه طلع غلط (L-CR-16729 مدفوعة على الجهاز ومش مسجّلة في الملف).
 */

/** حسابات داخلية مش عملاء: بيع/شراء بين المحل وفروعه ومحافظه. */
const INTERNAL_WORDS = ["مينا", "العربية", "المحفظة", "كرتونة"];

export const isInternalAccount = (name: string): boolean => INTERNAL_WORDS.some((w) => name.includes(w));

export interface ReceivableRow {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
  lastAt: string;
}

export interface ReceivablesReport {
  /** عملاء عليهم فلوس (رصيد موجب)، من الأعلى للأقل. */
  owing: ReceivableRow[];
  /** حسابات داخلية، مفصولة عشان ما تختلطش بالعملاء. */
  internal: ReceivableRow[];
  /** إجمالي المستحق على العملاء بس (من غير الداخلية). */
  total: number;
  count: number;
}

export function receivablesReport(input: {
  customers: readonly Party[];
  invoices: readonly Invoice[];
  payments: readonly Payment[];
  /**
   * الحسابات الداخلية بمعرّفاتها (`internal-accounts.ts`). لما تتبعت، التصنيف بيمشي **بالمعرّف بس**
   * ومافيش تخمين بالاسم. من غيرها السلوك القديم زي ما هو (توافق للخلف).
   */
  internalIds?: ReadonlySet<string> | null;
  /**
   * **خريطة الأرصدة من نفس سطح الشاشات** (٣٠ ديسمبر ٢٠٢٦): الشاشة بتبعت خريطة
   * `usePartyBalanceMapDeviceFirst` — نفس اللي القايمة والرئيسية والكشف بياخدوا منها. من غيرها
   * (تست قديم أو نداء مباشر) الحساب زي الأول بـ`deviceBalancesFor`، فالسلوك القديم متحفوظ.
   */
  balances?: ReadonlyMap<string, number> | null;
}): ReceivablesReport {
  const parties = [...input.customers];
  const map = input.balances ?? deviceBalancesFor(parties, [...input.invoices], [...input.payments]);

  // آخر حركة لكل طرف: أقصى تاريخ في فواتيره وسنداته.
  const last = new Map<string, string>();
  const bump = (partyId: string | null | undefined, at: string | null | undefined) => {
    if (!partyId || !at) return;
    const prev = last.get(partyId);
    if (!prev || String(at) > prev) last.set(partyId, String(at));
  };
  for (const i of input.invoices) bump(i.party_id, i.created_at);
  for (const p of input.payments) bump(p.party_id, p.created_at);

  const rows: ReceivableRow[] = [];
  for (const p of parties) {
    const id = String((p as { id?: string }).id ?? "");
    if (!id) continue;
    const balance = Number(map.get(balanceKey("customer", id)) ?? 0);
    // الصفر مش «عليه فلوس».
    if (!(Math.abs(balance) > 0.004)) continue;
    rows.push({
      id,
      name: String((p as { name?: string }).name ?? ""),
      phone: ((p as { phone?: string | null }).phone ?? null) as string | null,
      balance,
      lastAt: last.get(id) ?? String((p as { created_at?: string }).created_at ?? ""),
    });
  }

  const ids = input.internalIds ?? null;
  /**
   * **التصنيف بالمعرّف بس** (٢٩ ديسمبر ٢٠٢٦، قرار الأب): مطابقة الكلمات القديمة كانت بتشيل «العربية»
   * و«جهاز العربية» غلط، ودول **مش** من الأربعة اللي مينا سمّاهم — فالسكوت عليها كان بيحفظ العيب.
   * الكلمات بقت احتياطي للتوافق بس، لما مفيش تصنيف مبعوت أصلًا (`internalIds` مش موجودة).
   */
  const internalOf = (r: ReceivableRow) => (ids ? ids.has(r.id) : isInternalAccount(r.name));
  const owing = rows.filter((r) => r.balance > 0.004 && !internalOf(r)).sort((a, b) => b.balance - a.balance);
  const internal = rows.filter((r) => internalOf(r)).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
  const total = owing.reduce((n, r) => n + r.balance, 0);
  return { owing, internal, total: Math.round(total * 100) / 100, count: owing.length };
}
