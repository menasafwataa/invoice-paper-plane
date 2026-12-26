import { readSavedEntryNamed, writeOfflineEntryOnly, markOfflineStale } from "./offline-cache";
import type { Payment } from "./types";

/**
 * السند بيتكتب محليًا الأول — والمزامنة حاجة تانية بعد كده.
 *
 * قرار مينا (١٨ ديسمبر ٢٠٢٦): «السيرفر ليه حاجتين بس: الشركات والمزامنة». يعني:
 *  - الحفظ = الصف اتكتب على الجهاز. مش «السيرفر قبل».
 *  - المزامنة لو فشلت أو اتأخرت، السند بيفضل موجود ومحسوب، وبيتعلم «مش مترفع» بسببه.
 *  - مفيش سند بيتشال من البرنامج بسبب رد سيرفر.
 *
 * الصفوف نفسها بتتخزن في نسخة الجهاز الموجودة أصلًا (`payments`)، وحالة المزامنة في مفتاح صغير
 * منفصل — عشان ما نعملش مخزن تاني ولا نغيّر شكل البيانات المحفوظة.
 */
export type PaymentSync = "pending" | "refused" | "sent";

export interface PaymentSyncRow {
  sync: PaymentSync;
  error?: string | null;
  at: number;
}

const SYNC_KEY = (userId: string) => `payments-sync-v1:${userId}`;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readPaymentSync(userId: string): Record<string, PaymentSyncRow> {
  try {
    const raw = store()?.getItem(SYNC_KEY(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, PaymentSyncRow>) : {};
  } catch {
    return {};
  }
}

function writePaymentSync(userId: string, all: Record<string, PaymentSyncRow>): void {
  try {
    store()?.setItem(SYNC_KEY(userId), JSON.stringify(all));
  } catch {
    /* الحالة مساعدة، مش شرط لوجود السند */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("payments-local-change"));
}

export function paymentSyncOf(userId: string, id: string): PaymentSyncRow | undefined {
  return readPaymentSync(userId)[id];
}

const PAYMENTS_KEY = "payments";
const partyKey = (partyId: string) => `party_payments:${partyId}`;

/** الصف زي ما هو في نسخة الجهاز: نضيفه في الأول، ونستبدل نفس الـid لو موجود. */
async function upsertCopy(userId: string, name: string, row: Payment, queryKey: unknown[]): Promise<void> {
  // قراءة الصف نفسه بس (مش النسخة كلها) — ده اللي كان بيوقف شاشة السند ثواني طويلة.
  const saved = await readSavedEntryNamed<Payment[]>(userId, name).then((e) => e?.data).catch(() => undefined);
  if (saved !== undefined && !Array.isArray(saved)) return;
  const rows = Array.isArray(saved) ? saved : [];
  // **صف واحد بيتكتب لوحده**: قراءة النسخة كلها هنا كانت بتوقف شاشة السند ٥.٦ ثانية على جهاز
  // مينا (٢٠ ديسمبر ٢٠٢٦). الصف اللي بيتكتب هو نفس الصف، والمخزن هو نفسه.
  await writeOfflineEntryOnly(userId, name, {
    data: [row, ...rows.filter((x) => x?.id !== row.id)],
    savedAt: Date.now(),
    queryKey,
  } as never);
}

/**
 * السند اتكتب على الجهاز: صف كامل في نسخة السندات، وفي نسخة الطرف كمان لو موجودة، وحالته «مش مترفع».
 * بيتنادى قبل أي كلام مع السيرفر — ده هو «الحفظ».
 */
export async function rememberLocalPayment(userId: string, row: Payment): Promise<void> {
  if (!userId || !row?.id) return;
  await upsertCopy(userId, PAYMENTS_KEY, row, ["payments"]);
  /**
   * **السند اللي بيقول «اتحفظ» لازم يتقرا بعد الكتابة** (٢٦ ديسمبر ٢٠٢٦، مينا: «بحفظ السند ويقول
   * اتحفظ، وأرجع ألاقيه مش موجود»). بنقرا المخزن تاني ونتأكد إن الصف موجود بمعرّفه؛ لو مش موجود
   * بنرمي خطأ، والشاشة تقول «ما اتحفظش» بدل ما تطمّن على حاجة مش مكتوبة.
   */
  const back = await readSavedEntryNamed<Payment[]>(userId, PAYMENTS_KEY).catch(() => undefined);
  const persisted = Array.isArray(back?.data) && back!.data.some((x) => x?.id === row.id);
  if (!persisted) throw new Error("السند ما اتكتبش على الجهاز — الحفظ ما تمّش");
  if (row.party_id) {
    const partyCopy = await readSavedEntryNamed<Payment[]>(userId, partyKey(row.party_id)).then((e) => e?.data).catch(() => undefined);
    // نسخة طرف مش موجودة ما بتتعملش من صف واحد: كشف بسند واحد بلا تاريخ أسوأ من كشف لسه ما نزلش.
    if (Array.isArray(partyCopy)) await upsertCopy(userId, partyKey(row.party_id), row, ["party_payments", row.party_id]);
  }
  const all = readPaymentSync(userId);
  all[row.id] = { sync: "pending", at: Date.now() };
  writePaymentSync(userId, all);
  void markOfflineStale(["party_balances", "party_aging", "home_summary"], userId).catch(() => undefined);
}

/** المزامنة نجحت: الصف بيتحدّث باللي رجع من السيرفر، والحالة «مترفع». السند ما بيتشالش. */
export async function markPaymentSynced(userId: string, row: Payment): Promise<void> {
  if (!userId || !row?.id) return;
  await upsertCopy(userId, PAYMENTS_KEY, row, ["payments"]);
  const all = readPaymentSync(userId);
  all[row.id] = { sync: "sent", at: Date.now() };
  writePaymentSync(userId, all);
}

/** المزامنة فشلت: السند بيفضل، وبيتعلم بسببه. مفيش حذف ومفيش رقم بيتغيّر. */
export function markPaymentSyncFailed(userId: string, id: string, reason: string): void {
  if (!userId || !id) return;
  const all = readPaymentSync(userId);
  all[id] = { sync: "refused", error: reason.slice(0, 200), at: Date.now() };
  writePaymentSync(userId, all);
}

/**
 * سندات كانت في الطابور القديم ولسه ما اتبعتتش: بتتحول صفوف محلية مرة واحدة.
 * بتضيف بس — ما بتمسحش أي entry، فالتحويل لو وقع في النص ما بيضيّعش حاجة.
 */
export async function migrateQueuedPayments(userId: string, queued: Payment[]): Promise<number> {
  if (!userId || queued.length === 0) return 0;
  const saved = await readSavedEntryNamed<Payment[]>(userId, PAYMENTS_KEY).then((e) => e?.data).catch(() => undefined);
  const rows = Array.isArray(saved) ? saved : [];
  const have = new Set(rows.map((r) => r?.id));
  const missing = queued.filter((p) => p?.id && !have.has(p.id));
  if (missing.length === 0) return 0;
  await writeOfflineEntryOnly(userId, PAYMENTS_KEY, {
    data: [...missing, ...rows],
    savedAt: Date.now(),
    queryKey: ["payments"],
  } as never);
  const all = readPaymentSync(userId);
  for (const p of missing) all[p.id] = { sync: "pending", at: Date.now() };
  writePaymentSync(userId, all);
  return missing.length;
}

/**
 * **السند ما يغيبش من الرصيد في اللحظة اللي بين الجهاز والسيرفر** (٢٢ ديسمبر ٢٠٢٦، مينا: سند قبض
 * ١٠٠٠ على عميل عليه ١٠٠٠، الرصيد فضل ١٠٠٠).
 *
 * القاعدة القديمة كانت «اللي حالته مش `sent`»: أول ما السند يوصل السيرفر بيتعلّم `sent`، فيخرج من
 * هنا — وهو لسه **مش** في قايمة السندات اللي في الذاكرة (القراءة اللي بعد الإرسال لسه ما وصلتش).
 * في الفترة دي السند مش محسوب في أي حاجة، والرصيد يرجع لرقمه القديم لحد ما القايمة تتحدّث.
 *
 * القاعدة الجديدة: السند بيتشال من هنا **بس لما يبقى ظاهر في القايمة**. طول ما هو مش في القايمة،
 * بيتحسب من نسخة الجهاز — مرة واحدة بس، لأن `partyBalanceMapOf` بيتخطى أي سند موجود في القايمة.
 */
export function voucherRowsNotInList(
  copy: Payment[] | undefined,
  sync: Record<string, PaymentSyncRow>,
  listedIds: Set<string>,
): Payment[] {
  if (!Array.isArray(copy)) return [];
  // **المرفوض مش محسوب** (٢٢ ديسمبر ٢٠٢٦): الفلتر كان بيسأل عن `"failed"` — وهي كلمة **مش موجودة**
  // في البرنامج؛ القيمة اللي بتتكتب فعلًا `"refused"`. يعني السند اللي السيرفر رفضه كان بيفضل محسوب
  // في الرصيد **نهائي**، والعميل يبان عليه أقل من اللي عليه. النوع هنا مكتوب صح فـTypeScript يمسكها.
  return copy.filter((p) => !!p?.id && !listedIds.has(p.id) && sync[p.id]?.sync !== "refused");
}
