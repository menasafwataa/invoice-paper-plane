/**
 * **رقم السند** (عيب ٣٣٥، ٢٤ ديسمبر ٢٠٢٦): الكارت كان بيقول «نقدي · ٢٤/١٢/٢٠٢٦» ومفيش رقم سند
 * خالص — والورق اللي بيطلع من الطابعة كان بيتسلّم من غير رقم يتقال عليه.
 *
 * الرقم بيتولّد على الجهاز (قاعدة ١٦ ديسمبر: البرنامج محلي، والسيرفر للنسخ بس)، وبيتخزن في خزنة
 * الجهاز مربوطة بمعرّف السند: يتطبع بنفس الرقم كل مرة، وما بيتغيّرش لو التاريخ اتعدّل.
 *
 * - **الاتجاه** هو اللي بيحدد البادئة: قبض `RC` · صرف `PV`.
 * - **الترتيب** بالتاريخ: أول ما الشاشة تشوف سندات الشركة مرة واحدة، اللي مالوش رقم بياخد رقمه
 *   بترتيب تاريخه، فالقديم يبقى رقمه أصغر من الجديد. السند الجديد بياخد آخر رقم + ١.
 * - **الأرقام اللي فاتت مش بتتعاد**: العداد بيفضل مرفوع حتى لو السند اتحذف، لأن ورق طلع برّه.
 */
const KEY = (companyId: string) => `voucher-numbers-v1:${companyId}`;

export type VoucherDirection = "in" | "out";

/** بادئة الرقم حسب اتجاه الفلوس. */
export function voucherPrefix(direction: VoucherDirection): string {
  return direction === "in" ? "RC" : "PV";
}

/** الشكل اللي بيتطبع: RC-00042 */
export function formatVoucherNumber(direction: VoucherDirection, seq: number): string {
  const digits = String(Math.max(0, Math.trunc(seq)));
  return `${voucherPrefix(direction)}-${digits.padStart(Math.max(5, digits.length), "0")}`;
}

export interface VoucherNumberStore {
  /** معرّف السند → الرقم اللي اتكتب عليه. */
  byId: Record<string, string>;
  /** آخر رقم اتاخد في كل اتجاه، عشان الرقم اللي بعده ما يعيدش رقم اتطبع. */
  last: { in: number; out: number };
}

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** رقم التسلسل جوه الرقم المطبوع: «RC-00042» ⇒ 42. */
export function voucherSeqOf(number: string | null | undefined): number {
  const m = /(\d+)\s*$/.exec(String(number ?? "").trim());
  return m ? Number(m[1]) : 0;
}

/**
 * **العدّاد ما ينزلش تحت أعلى رقم موجود أبدًا** (٢٥ ديسمبر ٢٠٢٦): بعد استرجاع نسخة، السندات بتيجي
 * بأرقامها (RC-00001 · RC-00002) والخزنة فاضية، فالعدّاد يبدأ من صفر — وأول سند جديد بياخد
 * **RC-00001**، رقم مطبوع على ورقة قبل كده. القياس: بعد الاسترجاع طلع سند جديد بـRC-00001 وفيه
 * سند قديم بنفس الرقم. القاعدة: العدّاد بيترفع لأعلى رقم موجود في الخزنة، مش بيثق في `last` لوحدها.
 */
function raiseFloor(value: VoucherNumberStore): VoucherNumberStore {
  const last = { in: Number(value.last?.in) || 0, out: Number(value.last?.out) || 0 };
  for (const num of Object.values(value.byId ?? {})) {
    const dir: VoucherDirection = /^pv/i.test(String(num)) ? "out" : "in";
    last[dir] = Math.max(last[dir], voucherSeqOf(num));
  }
  return { byId: value.byId, last };
}

export function emptyStore(): VoucherNumberStore {
  return { byId: {}, last: { in: 0, out: 0 } };
}

export function readVoucherNumbers(companyId: string, ls: Storage | null = store()): VoucherNumberStore {
  try {
    const raw = ls?.getItem(KEY(companyId));
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<VoucherNumberStore> | null;
    const byId = Object.fromEntries(
      Object.entries(parsed?.byId ?? {}).filter(([, v]) => typeof v === "string" && v.length > 0),
    ) as Record<string, string>;
    const last = { in: Number(parsed?.last?.in) || 0, out: Number(parsed?.last?.out) || 0 };
    return { byId, last };
  } catch {
    return emptyStore();
  }
}

function write(companyId: string, value: VoucherNumberStore, ls: Storage | null): void {
  try {
    ls?.setItem(KEY(companyId), JSON.stringify(value));
  } catch {
    // مساحة مقفولة: الرقم بيتحسب في الذاكرة للعرض، وما بيتخزنش. مش سبب يمنع فتح الشاشة.
  }
}

export interface VoucherLike {
  id: string;
  created_at: string;
  direction?: string | null;
  party_type?: string | null;
  amount?: number | null;
  /**
   * **الرقم المكتوب على السند وقت إنشائه** (٢٥ ديسمبر ٢٠٢٦): `statement` بيكتب `nextReceiptNumber`
   * في الصف، والقوايم كانت بتتجاهله وتولّد رقماً تانياً من الترتيب — فالسند الواحد كان `RC-00004`
   * على الشاشة و`RC-00002` في النسخة الاحتياطية. الرقم اللي على السند هو المصدر.
   */
  number?: string | null;
}

/**
 * اتجاه السند: المخزّن، وإلا إشارة المبلغ، وإلا نوع الطرف — نفس ترتيب `directionOf` في المحاسبة
 * من غير ما نسحب `accounting.ts` هنا (الملف ده بيتستورد في الاختبارات لوحده).
 */
export function voucherDirectionOf(p: VoucherLike): VoucherDirection {
  if (p.direction === "in" || p.direction === "out") return p.direction;
  const amount = Number(p.amount) || 0;
  if (amount < 0) return "out";
  return p.party_type === "supplier" ? "out" : "in";
}

/**
 * يضمن إن كل سند ليه رقم، وبيرجّع الخزنة بعد الإضافة. السندات اللي ليها رقم ما بتتغيّرش.
 * الترتيب بالتاريخ، فالأقدم بياخد الرقم الأصغر — حتى لو الشاشة شافت السندات بترتيب تاني.
 */
export function assignVoucherNumbers(
  companyId: string,
  payments: VoucherLike[],
  ls: Storage | null = store(),
): VoucherNumberStore {
  const current = raiseFloor(readVoucherNumbers(companyId, ls));
  /**
   * **الرقم المخزّن على السند بيغلب التوليد** (٢٥ ديسمبر ٢٠٢٦): بيتحط في الخزنة الأول، وبعدها
   * التوليد بيكمّل الناقص بس. الرقم اللي اتطبع على ورقة ما بيتغيّرش مهما اتغيّر ترتيب القايمة.
   */
  const stored = payments.filter((p) => p?.id && typeof p.number === "string" && String(p.number).trim() !== "" && !current.byId[p.id]);
  if (stored.length) {
    const withStored = { byId: { ...current.byId }, last: { ...current.last } };
    for (const p of stored) withStored.byId[p.id] = String(p.number).trim();
    // **الرقم المخزّن بيرفع العدّاد كمان** (٢٥ ديسمبر ٢٠٢٦): من غيره أول سند جديد بياخد رقم مطبوع.
    write(companyId, raiseFloor(withStored), ls);
    return assignVoucherNumbers(companyId, payments, ls);
  }
  const missing = payments
    .filter((p) => p?.id && !current.byId[p.id])
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
  if (!missing.length) return current;
  const next = { byId: { ...current.byId }, last: { ...current.last } };
  for (const p of missing) {
    const dir = voucherDirectionOf(p);
    next.last[dir] += 1;
    next.byId[p.id] = formatVoucherNumber(dir, next.last[dir]);
  }
  write(companyId, next, ls);
  return next;
}

/** رقم سند واحد من الخزنة، أو null لو لسه ما اتاخدش (ما اتعرضش على الشاشة بعد). */
export function voucherNumberOf(storeValue: VoucherNumberStore, id: string): string | null {
  return storeValue.byId[id] ?? null;
}

/** رقم سند واحد، بيتولّد لو لسه مالوش رقم (شاشة كشف الحساب بتطبع من غير ما تعدّي على شاشة السندات). */
export function voucherNumberFor(companyId: string, payment: VoucherLike, ls: Storage | null = store()): string | null {
  if (!payment?.id) return null;
  const after = assignVoucherNumbers(companyId, [payment], ls);
  return voucherNumberOf(after, payment.id);
}

/**
 * **الأرقام بترجع مع النسخة** (قرار مينا، ٢٤ ديسمبر ٢٠٢٦): سند اترجع على جهاز جديد برقم جديد
 * معناه ورق طلع قبل كده بقى مالوش مقابل في البرنامج. الدمج بيحترم اللي على الجهاز: سند ليه رقم
 * ما بيتغيّرش، والعداد بياخد الأكبر من الاتنين عشان الرقم اللي بعده ما يعيدش رقم اتطبع.
 */
export function mergeVoucherNumbers(
  companyId: string,
  incoming: Partial<VoucherNumberStore> | null | undefined,
  ls: Storage | null = store(),
): VoucherNumberStore {
  const current = readVoucherNumbers(companyId, ls);
  const byId = { ...current.byId };
  for (const [id, number] of Object.entries(incoming?.byId ?? {})) {
    if (!id || typeof number !== "string" || !number) continue;
    if (!byId[id]) byId[id] = number;
  }
  const last = {
    in: Math.max(current.last.in, Number(incoming?.last?.in) || 0),
    out: Math.max(current.last.out, Number(incoming?.last?.out) || 0),
  };
  // العدّاد ما ينزلش تحت أعلى رقم مكتوب، حتى لو الملف جاي من جهاز عدّاده أقل.
  for (const number of Object.values(byId)) {
    const m = /^([A-Z]{2})-(\d+)$/.exec(number);
    if (!m) continue;
    const dir = m[1] === "RC" ? "in" : m[1] === "PV" ? "out" : null;
    if (dir) last[dir] = Math.max(last[dir], Number(m[2]) || 0);
  }
  const next = { byId, last };
  write(companyId, next, ls);
  return next;
}
