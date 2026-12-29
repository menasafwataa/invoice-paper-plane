import { writeOfflineEntryVerified } from "./offline-cache";
import type { Invoice } from "./types";

/**
 * **ترقيع لمرة واحدة: مدفوع ٨ فواتير اتصفّر في التعديل** (٢٩ ديسمبر ٢٠٢٦، مينا وافق على الجدول).
 *
 * العيب: مسار التعديل كان بيحفظ `payment_recorded: true` مع `paid_amount = 0` على فواتير مستوردة،
 * فبقت تتقرا مدفوعة صفر وبتزيد رصيد طرفها بالكامل. الجدول اللي مينا شافه ووافق عليه (٨ فواتير،
 * كلهم اتعملوا/اتعدّلوا بين ٢٠ و٢٨ ديسمبر ٢٠٢٦):
 *
 * L-CR-16709 ٦٬٢٤٠٫٠٠ · L-CR-16717 ١٬١٦٤٫٠٠ · L-CR-16720 **١٬٨٦٠٫٠٢** · L-CR-16729 ٦٬٨٨٧٫٠٠ ·
 * L-PU-16711 ٥٬٩٤٠٫٠٠ · L-PU-16713 ٣٬٥٠٠٫٠٠ · L-PU-16714 ٤٬٩٣١٫٠٠ · (بلا رقم) ٣٬١٤٠٫٠٠
 *
 * قواعد التنفيذ:
 * - **مرة واحدة بس**: علم على الجهاز، وما بيشتغلش تاني بعد كده.
 * - **العدد لازم ٨ بالظبط**: لو الشرط طلّع عدد تاني، ما بيكتبش ولا حاجة ويسجّل العدد في اللوج.
 * - **كل الـ٨ لهم رقم معتمد**: أي واحد ناقص ⇒ ما بيكتبش ولا حاجة. مفيش افتراض «الباقي = الإجمالي».
 * - الزيادة (مدفوع أكبر من الإجمالي) **مسموحة** — دي قاعدة مينا، بتنزل من الحساب القديم.
 * - **المدفوع بس** هو اللي بيتغيّر: مفيش أي لمس للإجماليات ولا للبنود ولا لأي رقم تاني.
 * - كل فاتورة بتتكتب في اللوج: الرقم · المدفوع القديم · الجديد.
 */

/**
 * **مرفوض — ما بيتنفّذش** (٢٩ ديسمبر ٢٠٢٦): مينا شاف جدول الـ٨ فواتير وقال «لا». الأرقام مش
 * معتمدة، والملف ده سايب على الفرع كمرجع بس: **مفيش أي مكان بيناديه** (اتشال من طابور بدء
 * التشغيل)، وكمان الدالة نفسها بترفض تشتغل طول ما `PAID_REPAIR_APPROVED = false`.
 * ما ينفعش يتنفّذ غير بأرقام جديدة معتمدة منه بنفسه.
 */
export const PAID_REPAIR_APPROVED = false;

export const PAID_REPAIR_FLAG = "paid-repair-423:v1";
export const PAID_REPAIR_EXPECTED = 8;
/** ٢٠ ديسمبر ٢٠٢٦ ٠٠:٠٠ (القاهرة) — بداية اليوم. */
const FROM = Date.parse("2026-12-20T00:00:00+02:00");
/** ٢٩ ديسمبر ٢٠٢٦ ٠٠:٠٠ — يعني «لحد آخر ٢٨ ديسمبر». */
const TO = Date.parse("2026-12-29T00:00:00+02:00");

/**
 * **الأرقام اللي مينا قالها** (٢٩ ديسمبر ٢٠٢٦). الطريقة اللي وافق عليها:
 * المدفوع = رصيد الطرف الحالي في البرنامج − الرصيد اللي قاله هو.
 *
 * وصل ٥ من ٨ لحد دلوقتي. التلاتة الباقيين (L-PU-16711 · L-PU-16714 لمحمود عليان،
 * L-PU-16713 لوليد عادل) **مش موجودين هنا**، والترقيع ما بيشتغلش غير لما كل الـ٨ يكون لهم رقم —
 * مفيش «الباقي = الإجمالي» كافتراضي.
 *
 * ملاحظة: في اتنين المدفوع أكبر من الإجمالي (زيادة ٢٧٥٫٠٢ و٥١٩٫٠٠) — ده صح بقاعدة الزيادة عند
 * مينا، والزيادة بتنزل من الحساب القديم. مش خطأ.
 */
export const PAID_REPAIR_FIGURES: Record<string, number> = {
  "L-CR-16720": 1860.02, // محمود فؤاد — الباقي ٥٠٠
  "L-CR-16729": 6887.0, // شنودة ادور — الباقي ٠
  "L-CR-16717": 1683.0, // احمد فريد المزالوة — الباقي ٠
  "L-CR-16709": 3475.0, // اسلام سوبر ماركت الاسراء — الباقي ١٬٥٠٠
  // (بلا رقم) حسين المزالوة ٣٬١٤٠٫٠٠ — **مفيش تغيير** (مدفوع ٠ هو الصح)، مش محتاج كتابة.
};

/** الفواتير اللي رقمها لسه ما وصلش: الترقيع بيقف عليها. */
export const PAID_REPAIR_PENDING = ["L-PU-16711", "L-PU-16714", "L-PU-16713"];

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface PaidRepairChange {
  id: string;
  number: string;
  from: number;
  to: number;
}

export interface PaidRepairPlan {
  ok: boolean;
  reason: string;
  changes: PaidRepairChange[];
}

/** الفاتورة داخلة في الترقيع؟ الشرط بالحقول دي بالظبط، مش تقدير. */
export function isPaidRepairTarget(inv: Invoice): boolean {
  if (!inv || !inv.id) return false;
  if (inv.payment_recorded !== true) return false;
  if (round2(Number(inv.paid_amount) || 0) !== 0) return false;
  const number = String(inv.number ?? "").trim();
  if (number && !number.startsWith("L-")) return false;
  const at = Date.parse(String(inv.created_at ?? ""));
  if (!Number.isFinite(at) || at < FROM || at >= TO) return false;
  return round2(Number(inv.total) || 0) > 0;
}

/** الخطة: مين هيتغيّر ولا لأ. **ما بتكتبش حاجة** — الحساب بس. */
export function planPaidRepair(invoices: Invoice[]): PaidRepairPlan {
  const targets = (invoices ?? []).filter(isPaidRepairTarget);
  if (targets.length !== PAID_REPAIR_EXPECTED) {
    return { ok: false, reason: `count:${targets.length}`, changes: [] };
  }
  const changes: PaidRepairChange[] = [];
  for (const inv of targets) {
    const number = String(inv.number ?? "").trim();
    const from = round2(Number(inv.paid_amount) || 0);
    /**
     * **مفيش رقم مأخوذ من الإجمالي كافتراضي**: أي فاتورة من الثمانية مالهاش رقم من مينا ⇒ الخطة
     * بترفض بالكامل (ما فيش كتابة جزئية). حسين المزالوة (بلا رقم) مدفوعه الصح ٠ — يعني مفيش تغيير،
     * وبيتخطى من غير ما يوقف الخطة.
     */
    const figure = number ? PAID_REPAIR_FIGURES[number] : 0;
    if (figure === undefined) return { ok: false, reason: `missing-figure:${number || "(بلا رقم)"}`, changes: [] };
    if (round2(figure) === from) continue; // مفيش تغيير
    if (figure < 0) return { ok: false, reason: `negative:${number}`, changes: [] };
    changes.push({ id: String(inv.id), number: number || "(بلا رقم)", from, to: round2(figure) });
  }
  return { ok: true, reason: "ok", changes };
}

function flagSet(userId: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(`${PAID_REPAIR_FLAG}:${userId}`) === "1";
  } catch {
    return false;
  }
}

function setFlag(userId: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(`${PAID_REPAIR_FLAG}:${userId}`, "1");
  } catch {
    // مساحة مش متاحة: الترقيع بيكمّل، والعلم بيتحاول تاني في الفتحة الجاية.
  }
}

/** سطر في اللوج لكل فاتورة اتغيّرت — الرقم والقديم والجديد. */
export function paidRepairLogLine(change: PaidRepairChange): string {
  return `paid-repair-423: ${change.number} ${change.from} -> ${change.to}`;
}

export interface PaidRepairResult {
  ran: boolean;
  reason: string;
  applied: number;
}

/**
 * التنفيذ: بيكتب `paid_amount` بس على نسخة الجهاز، ويتحقق بعد الكتابة.
 * ما بيقولش «تم» غير لما كل الصفوف تتكتب.
 */
export async function applyPaidRepair(userId: string, invoices: Invoice[]): Promise<PaidRepairResult> {
  // **مفيش تنفيذ قبل موافقة مينا على الأرقام.** الجدول اللي اتعرض عليه اترفض.
  if (!PAID_REPAIR_APPROVED) return { ran: false, reason: "not-approved", applied: 0 };
  if (!userId) return { ran: false, reason: "no-user", applied: 0 };
  if (flagSet(userId)) return { ran: false, reason: "already", applied: 0 };
  const plan = planPaidRepair(invoices);
  if (!plan.ok) {
    // العدد مش ٨ ⇒ **ما يتكتبش ولا حاجة**، والعدد في اللوج.
    console.warn(`paid-repair-423: aborted (${plan.reason})`);
    return { ran: false, reason: plan.reason, applied: 0 };
  }
  let applied = 0;
  for (const change of plan.changes) {
    const row = (invoices ?? []).find((inv) => String(inv.id) === change.id);
    if (!row) continue;
    // المدفوع بس — كل حقل تاني زي ما هو بالحرف.
    const next = { ...row, paid_amount: change.to } as Invoice;
    const written = await writeOfflineEntryVerified(userId, `invoice:${change.id}`, {
      data: next,
      savedAt: Date.now(),
    }).catch(() => false);
    if (!written) {
      console.warn(`paid-repair-423: write failed for ${change.number}`);
      continue;
    }
    applied += 1;
    console.warn(paidRepairLogLine(change));
  }
  if (applied !== plan.changes.length) {
    // ترقيع ناقص: العلم ما بيتحطش، والمحاولة بتتعاد في الفتحة الجاية (نفس الشرط ونفس الجدول).
    console.warn(`paid-repair-423: partial ${applied}/${plan.changes.length}`);
    return { ran: true, reason: "partial", applied };
  }
  setFlag(userId);
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("invoices-downloaded"));
  } catch {
    // الشاشات بتتحدّث لوحدها لو الحدث مش متاح.
  }
  return { ran: true, reason: "ok", applied };
}
