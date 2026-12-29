/**
 * تسوية حساب المندوب — كل رقم بيتحسب من المستندات اللي على الجهاز.
 *
 * الأربعة اللي مينا طلبهم (١٨ ديسمبر): العهدة اللي معاه · اللي حصّله · اللي صرفه · اللي رجّعه،
 * والفرق اللي عليه أو ليه. المعادلة نفس معادلة `member_cash()` على السيرفر بالحرف، عشان رقم
 * الشاشة ورقم الدالة ما يختلفوش أبداً:
 *
 *   الفرق = (تسليم عهدة − تسوية) + (مبيعات نقدية وآجلة مدفوعة − مرتجعات) + تحصيلات − مصاريف
 *
 * - «العهدة اللي معاه»: تسليم العهدة ناقص التسويات، يعني العهدة المفتوحة عليه.
 * - «اللي حصّله»: المدفوع على فواتير البيع (نقدي وآجل) ناقص المرتجعات، زائد سندات تحصيل العملاء
 *   (والسند المعاكس — فلوس رجعت للعميل — بيتخصم مش بيتجمع).
 * - «اللي صرفه»: مصاريفه هو، زائد اللي دفعه كاش لموردين (واللي رجع من المورد بيتخصم).
 * - «اللي رجّعه»: التسويات (تسوية العهدة).
 * - الفرق موجب = كاش في إيده (عليه)، سالب = الشركة مدينة له.
 *
 * كل الدوال هنا نقيّة: بتاخد صفوف محفوظة على الجهاز وبترجّع أرقام، فمفيش سيرفر في الطريق.
 */

import { voucherEffect } from "./accounting";
import { cairoDay } from "./cairo-time";
import type { Advance, Expense, Invoice, Payment } from "./types";

/** أقل حقول محتاجينها من كل مستند — نفس الأعمدة اللي في نسخة الجهاز. */
/**
 * هل الفلوس دي **كاش في إيد المندوب** فعلاً؟
 *
 * إنستا باي/فيزا/محفظة/تحويل بنكي/شيك مش نقدية في جيبه: بتروح على الحساب أو البنك. الحساب كان
 * بيعدّها كلها كاش، فمندوب حصّل ١,٠٠٠ إنستا باي و٢,٠٠٠ كاش وسند ٥٠٠ فيزا كان بيتطالب بـ٣,٥٠٠
 * والكاش الحقيقي ٢,٠٠٠ (١٨ ديسمبر ٢٠٢٦). والشيك «تحت التحصيل» ما يتحسبش كاش (قرار مينا).
 */
const CASH_WORDS = new Set(["", "نقدي", "cash", "كاش"]);

function isCashMethod(method: string | null | undefined): boolean {
  return CASH_WORDS.has(String(method ?? "").trim());
}

/** المدفوع كاش على فاتورة: من تقسيم الطرق لو موجود، وإلا المبلغ كله لو الطريقة نقدي. */
function cashPaid(paid: number, parts: Array<{ method?: string | null; amount?: number }> | null | undefined): number {
  if (!parts || parts.length === 0) return paid;
  /**
   * **أجزاء مش مطابقة للمدفوع مش تقسيم** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
   *
   * المستندات القديمة اللي اتسجلت بأجزاء ١٠٠٠ ومدفوع ٧٠٠: الحساب من الأجزاء كان بيطالب المندوب
   * بـ١٠٠٠ كاش بدل ٧٠٠. القاعدة: مجموع الأجزاء لازم يساوي `paid_amount` — غير كده المبلغ الصح هو
   * `paid_amount`، والتقسيم ما بيتقراش. **قراءة بس: مفيش رقم محفوظ بيتغيّر.**
   */
  const partsSum = Math.round(parts.reduce((s, p) => s + (Number(p.amount) || 0), 0) * 100) / 100;
  if (Math.abs(partsSum - Math.round((Number(paid) || 0) * 100) / 100) > 0.004) return paid;
  let cash = 0;
  for (const p of parts) if (isCashMethod(p.method)) cash += Number(p.amount) || 0;
  return Math.round(cash * 100) / 100;
}

type InvoiceLike = Pick<Invoice, "invoice_type" | "paid_amount" | "total" | "created_at"> & {
  /** تقسيم المدفوع على الطرق: الكاش بس هو اللي في إيد المندوب. */
  paid_parts?: Array<{ method?: string | null; amount?: number }> | null;
  /** الفلوس اللي رجعت مع المرتجع — على الفاتورة نفسها، مش على سند. */
  refund_cash?: number | null;
  created_by?: string | null;
  /** The original invoice a return points at: a return on a cash sale takes cash out of the till. */
  id?: string;
  ref_invoice_id?: string | null;
};
type PaymentLike = Pick<Payment, "party_type" | "amount" | "created_at"> & {
  created_by?: string | null;
  direction?: Payment["direction"];
  /** طريقة القبض: الشيك والإنستا باي مش كاش في إيده. */
  method?: string | null;
};
type ExpenseLike = Pick<Expense, "amount" | "created_at"> & { created_by?: string | null };
type AdvanceLike = Pick<Advance, "member_id" | "kind" | "amount" | "created_at">;

export interface SettlementInput {
  /** الأعضاء اللي عايزين صف لكل واحد فيهم، حتى اللي ملهوش حركة. */
  memberIds: string[];
  invoices: InvoiceLike[];
  payments: PaymentLike[];
  expenses: ExpenseLike[];
  advances: AdvanceLike[];
  /** يوم القاهرة (YYYY-MM-DD) لقفل يوم واحد، أو null/مسكوت لكل التاريخ. */
  day?: string | null;
  /**
   * `true`: الرقم **تراكمي لحد آخر اليوم المختار** (كل اللي قبله + هو)، مش حركة اليوم لوحده.
   * ده اللي «قفل اليوم» لازم يعرضه: مندوب اتسلّم ١٠٠٠ يوم ١٥ وحصّل ٥٠٠ يوم ١٦، الكاش اللي في إيده
   * يوم ١٦ هو ١٥٠٠ مش ٥٠٠.
   */
  upToDay?: boolean;
}

/**
 * معرّف صف «بدون مندوب»: الحركة اللي مالهاش مالك (المستوردة والقديمة) بتتحسب على صف واحد باسم
 * واضح، بدل ما تختفي من التسوية وتفضل في نقدي الشركة من غير تفسير.
 */
export const NO_REP_ID = "__no_rep__";

export interface RepSettlement {
  memberId: string;
  /** تسليم عهدة (اللي اتسلّمه). */
  custodyIn: number;
  /** تسويات (اللي رجّعه من العهدة). */
  custodyBack: number;
  /** العهدة المفتوحة عليه: تسليم − تسوية. */
  custodyOpen: number;
  /** المدفوع على مبيعاته النقدية والآجلة. المرتجع ما بيخصمش هنا — سند الصرف هو اللي بيخصم. */
  cashSales: number;
  /** سندات تحصيل العملاء، ناقص السندات المعاكسة (فلوس رجعت للعميل). */
  collected: number;
  /**
   * **فلوس رجعت للعميل مع مرتجع كاش** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: مرتجع نقدي ١٠٠ كان بيطلع
   * «تحصيلات −100» و«اللي رجّعه 0»). كان بيتخصم من `collected`، فالتحصيل يبان بالسالب ومفيش سطر
   * بيقول إن الفلوس دي خرجت في مرتجع. بقى سطر لوحده، وبيتخصم في الفرق زي أي فلوس خارجة.
   */
  returned: number;
  /** مصاريفه — **المصروفات بس**، مش فلوس اشتغل بها. */
  spent: number;
  /**
   * **فلوس خرجت لشراء بضاعة، مش مصروف** (٢٤ ديسمبر ٢٠٢٦، ٣٤٢): فاتورة شراء نقدي ٥٠ كانت بتظهر
   * «مصاريف ٥٠» في العهدة، وتقرير المصروفات يقول ٠ — تصنيفين لنفس الـ٥٠، وصافي الربح بيتبني على
   * واحد منهم. القرار: المدفوع للموردين سطر لوحده، والمصروفات تفضل مصروفات.
   */
  supplierPaid: number;
  /** موجب: كاش في إيده. سالب: الشركة مدينة له. */
  difference: number;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** هل المستند واقع في اليوم المطلوب؟ اليوم بتوقيت القاهرة، زي الدالة على السيرفر. */
function inDay(iso: string, day: string | null | undefined): boolean {
  if (!day) return true;
  return cairoDay(iso) === day;
}

/** داخل المدى: يوم واحد، أو كل ما لحد آخر اليوم المختار. */
function within(iso: string, input: { day?: string | null; upToDay?: boolean }): boolean {
  if (!input.day) return true;
  const d = cairoDay(iso);
  if (!d) return false;
  return input.upToDay ? d <= input.day : d === input.day;
}

/**
 * كاش المبيعات من فاتورة: المدفوع على بيع، والمرتجع بيتخصم بقيمته **لو الأصل كان بيع نقدي**.
 *
 * مرتجع على فاتورة آجلة بيقلّل دين العميل بس — مفيش كاش خرج من الدرج. قبل كده كان بيتخصم من
 * «المبيعات النقدية» برضه: نقدي ٥٠٠ + مرتجع ١٠٠ على آجلة كانت الشاشة تقول ٤٠٠ والصح ٥٠٠.
 * نفس القاعدة على السيرفر في `member_cash` (ميجريشن 20261218120000).
 *
 * الأصل بيوصل من قايمة فواتير الجهاز. لو الأصل مش موجود (فاتورة قديمة اتشالت)، المرتجع ما بيخصمش —
 * نفس اللي السيرفر بيعمله لما ما يلاقيش الأصل.
 */
export function invoiceCash(inv: InvoiceLike, original?: InvoiceLike | null): number {
  if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") {
    // الكاش بس: البيع المدفوع إنستا باي مش فلوس في إيده.
    return cashPaid(Number(inv.paid_amount) || 0, inv.paid_parts);
  }
  if (inv.invoice_type === "sale_return") {
    // **المرتجع ما بيخصمش من الكاش هنا خالص**. الفلوس اللي رجعت للعميل بتتحسب من **سند الصرف** بس
    // (`paymentCash`). قبل كده مرتجع بإشعار دائن (مفيش كاش خرج) كان بيتخصم من كاش المندوب، والمرتجع
    // الكاش اللي ليه سند كان بيتخصم مرتين.
    return 0;
  }
  return 0;
}

/** تحصيل العميل من سند: موجب داخل، سالب لو فلوس رجعت للعميل. */
export function paymentCash(p: PaymentLike): number {
  if (p.party_type !== "customer") return 0;
  if (!isCashMethod(p.method)) return 0;
  return -voucherEffect(p.party_type, p.direction, p.amount);
}

/**
 * كاش المورد من سند: موجب لما المندوب يدفع له كاش (فلوس خرجت من إيده)، سالب لما المورد يرجّع.
 *
 * السند ده كان مش محسوب في أي خانة: `member_cash` على السيرفر بتجمع سندات العملاء بس،
 * و`paymentCash` هنا كمان. مندوب دفع ٤٠٠ كاش لمورد كان بيبان إن الفلوس لسه معاه.
 * نفس منطق الـSQL بالحرف: `-balance_effect` — للسند العادي (out) موجب، وللمرتجع (in) سالب.
 */
export function supplierCash(p: PaymentLike): number {
  if (p.party_type !== "supplier") return 0;
  if (!isCashMethod(p.method)) return 0;
  return -voucherEffect(p.party_type, p.direction, p.amount);
}

/**
 * تسوية كل مندوب. صف واحد لكل عضو في `memberIds`، بالترتيب، وفيه الأربعة والفرق.
 *
 * أي مستند من غير `created_by` (صف قديم قبل الأدوار) بيتحسب على صاحبه اللي في العمود؛ ولو مفيش
 * صاحب أصلاً بيتحسب لـ«بدون مندوب» ومش بيتحط على حد بالغلط.
 */
export function settleReps(input: SettlementInput): RepSettlement[] {
  const byMember = new Map<string, RepSettlement>();
  const row = (id: string): RepSettlement => {
    let r = byMember.get(id);
    if (!r) {
      r = {
        memberId: id,
        custodyIn: 0,
        custodyBack: 0,
        custodyOpen: 0,
        cashSales: 0,
        collected: 0,
        returned: 0,
        spent: 0,
        supplierPaid: 0,
        difference: 0,
      };
      byMember.set(id, r);
    }
    return r;
  };
  // كل عضو مطلوب بيبدأ بصف أصفار، عشان الشاشة تعرضه حتى لو لسه ملهوش حركة.
  for (const id of input.memberIds) row(id);

  for (const a of input.advances) {
    if (!within(a.created_at, input)) continue;
    const r = row(a.member_id);
    if (a.kind === "give") r.custodyIn += Number(a.amount) || 0;
    else r.custodyBack += Number(a.amount) || 0;
  }
  // الأصل بتاع كل مرتجع: مرتجع على آجلة مابيلمسش الكاش.
  const byId = new Map<string, InvoiceLike>();
  for (const inv of input.invoices) {
    const id = (inv as { id?: string }).id;
    if (id) byId.set(id, inv);
  }
  for (const inv of input.invoices) {
    // صف بلا مندوب مش بيتشال: كان بيتخطى، ففاتورة ٥٠٠ بلا مالك كانت تختفي من التسوية وتفضل في
    // نقدي الشركة — التسوية عمرها ما تساوي الشركة. بتروح على صف «بدون مندوب» (مينا، 18 ديسمبر 2026).
    const owner = inv.created_by || NO_REP_ID;
    if (!within(inv.created_at, input)) continue;
    const ref = (inv as { ref_invoice_id?: string | null }).ref_invoice_id;
    row(owner).cashSales += invoiceCash(inv, ref ? byId.get(ref) ?? null : null);
    // **شراء نقدي: الفلوس خرجت من إيده**. فاتورة الشراء مش بتكتب سند صرف (`new-invoice.tsx` بتبعث
    // `payment = null`)، و`invoiceCash` بترجّع صفر لأي فاتورة شراء، فالمدفوع على الشراء كان ما
    // بيتحسبش في «اللي صرفه» خالص: نفس الـ١٠٠٠ مدفوعة للمورد كفاتورة شراء كانت بتطلّع «صرفه ٠»
    // والفرق ٠، وكمندوب كان بيتطالب بفلوس دفعها (مني، ١٨ ديسمبر ٢٠٢٦).
    if (inv.invoice_type === "purchase") row(owner).supplierPaid += cashPaid(Number(inv.paid_amount) || 0, inv.paid_parts);
    /**
     * **مرتجع الشراء فلوس رجعت لإيده** (٢٠ ديسمبر ٢٠٢٦): كان مفيش فرع للمرتجع خالص، فمندوب اشترى
     * بـ٤٥٠ ورجّع بـ١٥٠ كاش كان بيتطالب بالـ٤٥٠ كلها. نفس تعبير `accounting.ts` بالحرف
     * (`cashPaid(paid_amount) + refund_cash`) — والمعادلة واحدة في العميل والسيرفر والتقارير،
     * حتى لو `paid_amount` على المرتجع صفر دلوقتي.
     */
    /**
     * **مرتجع بيع كاش: فلوس خرجت من إيده** (٢٤ ديسمبر ٢٠٢٦، ٣٤٥): على السيرفر الحفظ بيكتب سند صرف
     * للمرتجع الكاش، والبرنامج محلي — فمفيش سند بيتكتب، والخزنة كانت تفضل زي ما هي (٠) بينما رصيد
     * العميل بيتخصم. القاعدة: الكاش اللي رجع مع مرتجع بيع بيتخصم من التحصيل، ولو المرتجع مش مربوط
     * بفاتورة أصل الكاش هو إجمالي المرتجع.
     */
    if (inv.invoice_type === "sale_return") {
      const refunded = Number((inv as { refund_cash?: number | null }).refund_cash) || 0;
      const kind = String((inv as { refund_kind?: string | null }).refund_kind ?? "");
      // المرتجع القديم اللي مالوش `refund_kind` ما بنخترعش إنه كاش.
      if (kind === "cash" && refunded > 0) row(owner).returned += refunded;
    }
    if (inv.invoice_type === "purchase_return") {
      row(owner).supplierPaid -= cashPaid(Number(inv.paid_amount) || 0, inv.paid_parts) + (Number(inv.refund_cash) || 0);
    }
  }
  for (const p of input.payments) {
    const owner = p.created_by || NO_REP_ID;
    if (!within(p.created_at, input)) continue;
    // سند المورد فلوس خرجت من إيده، فبيتحسب في «اللي صرفه» — زي `member_cash` بالحرف.
    if (p.party_type === "supplier") row(owner).supplierPaid += supplierCash(p);
    /**
     * **سند صرف العميل في «اللي صرفه»** (٢٧ ديسمبر ٢٠٢٦): كان بيتخصم من التحصيلات (٤٠٠ − ٥٥ = ٣٤٥)
     * و«اللي صرفه» يفضل صفر. دلوقتي التحصيلات ٤٠٠ والصرف ٥٥، والفرق (تحصيلات − صرف) زي ما هو.
     */
    else if (String((p as { direction?: string | null }).direction ?? "in") === "out")
      row(owner).spent += Math.abs(Number(p.amount) || 0);
    else row(owner).collected += paymentCash(p);
  }
  for (const e of input.expenses) {
    const owner = e.created_by || NO_REP_ID;
    if (!within(e.created_at, input)) continue;
    row(owner).spent += Number(e.amount) || 0;
  }

  const out = input.memberIds.map((id) => row(id));
  // صف «بدون مندوب» بيظهر بس لما يكون فيه حركة فعلية — مفيش سطر فاضي في التسوية.
  const orphan = byMember.get(NO_REP_ID);
  if (orphan && (orphan.cashSales || orphan.collected || orphan.spent || orphan.supplierPaid || orphan.custodyIn || orphan.custodyBack)) {
    out.push(orphan);
  }
  for (const r of out) {
    r.custodyIn = round2(r.custodyIn);
    r.custodyBack = round2(r.custodyBack);
    r.custodyOpen = round2(r.custodyIn - r.custodyBack);
    r.cashSales = round2(r.cashSales);
    r.collected = round2(r.collected);
    r.returned = round2(r.returned);
    r.spent = round2(r.spent);
    r.supplierPaid = round2(r.supplierPaid);
    // الرصيد زي ما هو: الفلوس الخارجة كلها بتتخصم، بس كل واحدة باسمها على الشاشة.
    r.difference = round2(r.custodyOpen + r.cashSales + r.collected - r.returned - r.spent - r.supplierPaid);
  }
  return out;
}

/** تسوية مندوب واحد، أو null لو مش في القايمة. */
export function settlementOf(rows: RepSettlement[], memberId: string | null | undefined): RepSettlement | null {
  if (!memberId) return null;
  return rows.find((r) => r.memberId === memberId) ?? null;
}

/** جانبه من الفرق: عليه (كاش في إيده) · ليه (الشركة مدينة له) · مطابق. */
export function settlementSide(difference: number): "on" | "for" | "even" {
  const v = Number(difference) || 0;
  if (Math.abs(v) < 0.005) return "even";
  return v > 0 ? "on" : "for";
}

/**
 * الفرق زي ما بيتكتب على الورق: «عليه ١٥٠» / «ليه ٤٠» / «مطابق».
 * الكلمة نفسها بتتترجم في الشاشة، والدالة بترجّع النوع والمبلغ المطلق.
 */
export function settlementFigure(difference: number): { side: "on" | "for" | "even"; amount: number } {
  return { side: settlementSide(difference), amount: round2(Math.abs(Number(difference) || 0)) };
}

/**
 * صفوف كشف التسوية للطباعة و PDF: بند لكل رقم من الأربعة، وبعده الفرق.
 * `labels` جاية من الشاشة (مترجمة) عشان الدالة تفضل نقيّة.
 */
export function settlementRows(
  r: RepSettlement,
  labels: {
    custody: string;
    collected: string;
    spent: string;
    /** مدفوعات الموردين — فلوس خرجت من إيده، وبتتخصم من الفرق، فلازم تبان في الورق. */
    supplier: string;
    returned: string;
    difference: string;
    on: string;
    for: string;
    even: string;
  },
  money: (n: number) => string,
): Array<[string, string]> {
  const fig = settlementFigure(r.difference);
  // **الورق لازم يجمع على «الفرق».** السطر الأول كان «العهدة اللي معاه» = المفتوحة (تسليم − تسوية)،
  // وتحته «اللي رجّعه» بيتشال تاني: ٨٠٠ + ٥٠٠ − ٥٠ − ٢٠٠ = ١٠٥٠، والفرق المطبوع ١٢٥٠ — الفرق بينهم
  // هو التسوية بالظبط، فالقارئ ما يقدرش يجمع الورقة. السطر الأول بقى **التسليم** (١٠٠٠)، والطرح
  // واحد: ١٠٠٠ + ٥٠٠ − ٥٠ − ٢٠٠ = ١٢٥٠ (١٨ ديسمبر ٢٠٢٦).
  return [
    [labels.custody, money(r.custodyIn)],
    [labels.collected, money(r.cashSales + r.collected)],
    [labels.spent, money(r.spent)],
    /**
     * **مدفوعات الموردين سطر في الورق** (٢٧ ديسمبر ٢٠٢٦، المراجع): المعادلة بتطرح `supplierPaid`
     * والورق ما كانش بيظهره، فالقارئ يجمع سطور الكشف ويطلع له رقم مختلف عن «الفرق» المطبوع.
     * القاعدة: كل حد في المعادلة = سطر في الورق.
     */
    [labels.supplier, money(r.supplierPaid)],
    // «اللي رجّعه» = تسويات العهدة + مرتجعات كاش للعملاء. الورق لازم يجمع على «الفرق».
    [labels.returned, money(r.custodyBack + r.returned)],
    [
      labels.difference,
      fig.side === "even" ? labels.even : `${fig.side === "on" ? labels.on : labels.for} ${money(fig.amount)}`,
    ],
  ];
}
