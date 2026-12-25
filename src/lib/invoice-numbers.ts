import type { InvoiceType } from "./types";
import { readQueue, setQueuedNumber } from "./offline-queue";
import { t } from "./i18n";
import { isLocalOnly } from "./local-only";
import { toast } from "sonner";
import { traceOn } from "./trace-flag";

/**
 * Invoice numbers taken on the device, from a block the server reserved for this user. The number is
 * final the moment it is written on the invoice, so the paper that leaves the printer carries the
 * same number the server will keep. Nothing here waits on the network when a sale is saved: the
 * block is fetched in the background and a number is just the next one in it.
 */
export interface NumberBlock {
  next: number;
  last: number;
}

const KEY = (userId: string) => `inumbers-v1:${userId}`;

/**
 * **تتبع الترقيم** (`?trace=number`) — مينا: «الرقم بيتكرر بعد الحذف».
 *
 * بيسجّل كل رقم بيتصدر: من فين (بلوك السيرفر / السلسلة المحلية)، والعدّاد والأرضية قبل وبعد،
 * ومفتاح التخزين. الكونسول: `__numberTrace`.
 */
/**
 * **وقت كل نداء، مش وقت التحميل** (٢٥ ديسمبر ٢٠٢٦): كان `const` بيتحسب مرة واحدة، فأي فتح من غير
 * `?trace=number` كان بيسيب التتبّع ميت للأبد (نفس عيب `?trace=order`). التفاصيل في `trace-flag.ts`.
 */
const numberTraceOn = (): boolean => traceOn("number");

export function numberTrace(step: string, data: Record<string, unknown>): void {
  if (!numberTraceOn()) return;
  const w = window as unknown as { __numberTrace?: unknown[] };
  const row = { step, at: new Date().toISOString(), ...data };
  w.__numberTrace = [...(w.__numberTrace ?? []), row];
  // eslint-disable-next-line no-console
  console.log("[number]", step, data);
}
/**
 * A block is this big, and a new one is asked for when fewer than REFILL_BELOW numbers are left.
 *
 * A block of 100 was spent in a morning of printing, and a phone that stays in a shop with no signal
 * for a day then had nothing to print with. The block is ten times bigger and it is topped up when
 * half of it is gone, so a device that can reach the network even once a week always has at least
 * five hundred numbers in hand. The numbers skipped by an unused block are the price of that, and a
 * gap in the sequence is already what he accepts.
 */
export const BLOCK_SIZE = 1000;
export const REFILL_BELOW = 500;
/**
 * What the server hands over in one call: reserve_invoice_numbers refuses anything over 200 with
 * «count must be between 1 and 200». The device therefore tops up in steps of 200 until it holds a
 * whole BLOCK_SIZE.
 */
export const RESERVE_STEP = 200;

const PREFIX: Record<InvoiceType, string> = {
  cash_sale: "CS",
  credit_sale: "CR",
  purchase: "PU",
  sale_return: "SR",
  purchase_return: "PR",
} as Record<InvoiceType, string>;

/** The number the way the server writes it: [rep-]CS-00042. */
export function formatInvoiceNumber(type: InvoiceType, seq: number, repCode?: string | null): string {
  const digits = String(seq);
  return `${repCode ? `${repCode}-` : ""}${PREFIX[type] ?? "PR"}-${digits.padStart(Math.max(5, digits.length), "0")}`;
}

/**
 * **الرقم اللي المستخدم بيشوفه** (٢٥ ديسمبر ٢٠٢٦): على الجهاز الرقم بيبدأ بـ`L-CS-`/`L-CR-` لحد ما
 * السيرفر يدّي الرقم الحقيقي. النسخة الاحتياطية كانت بتصدّر `L-CR-00004` والشاشة بتوري `00004` —
 * رقمين لنفس المستند، والاسترجاع بيرجّع مستندات بأرقام غير اللي المالك شافها. الدالة دي هي المصدر
 * الواحد للشكل المعروض، والنسخة بتستخدمها زي الشاشة.
 */
export function displayInvoiceNumber(number: string | null | undefined): string | null {
  const raw = String(number ?? "").trim();
  if (!raw) return null;
  /**
   * **الرقم المؤقت بيفضل متعلّم** (٢٥ ديسمبر ٢٥ ٢٠٢٦، قياس المراجع: فاتورتين على نفس الجهاز
   * طلعوا **00005** الاتنين). الشاشة كانت بتشيل البادئة `L-CS-` وتوري آخر ٥ أرقام، فالرقم المحلي
   * المؤقت (`L-CS-00005`) يبان زي رقم حقيقي جاي من جهاز تاني (`00005`) — تصادم في العرض مش في
   * التخزين، ومينا بيشوف رقمين لنفس المستند.
   *
   * القاعدة: الرقم المحلي بيتعرض ببادئته (`L-CS-00005`) لحد ما يتزامن وياخد رقم السيرفر. الرقم
   * الحقيقي زي ما هو.
   */
  return raw;
}

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readBlocks(userId: string): NumberBlock[] {
  try {
    const raw = store()?.getItem(KEY(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? (parsed as NumberBlock[]).filter((b) => Number.isFinite(b?.next) && Number.isFinite(b?.last) && b.next <= b.last)
      : [];
  } catch {
    return [];
  }
}

function writeBlocks(userId: string, blocks: NumberBlock[]) {
  store()?.setItem(KEY(userId), JSON.stringify(blocks));
}

export function numbersLeft(userId: string): number {
  return readBlocks(userId).reduce((n, b) => n + (b.last - b.next + 1), 0);
}

/** Adds a block the server just reserved. */
export function addBlock(userId: string, first: number, last: number) {
  if (!(Number.isFinite(first) && Number.isFinite(last)) || last < first) return;
  writeBlocks(userId, [...readBlocks(userId), { next: first, last }]);
}

/**
 * The next number, or null when the device has none left (no block yet, or it ran out offline).
 * The number is used up when it is taken: a sale that is later refused keeps its number and never
 * gives it to another invoice.
 */
export function takeInvoiceNumber(userId: string, type: InvoiceType, repCode?: string | null): string | null {
  const blocks = readBlocks(userId);
  const first = blocks[0];
  /**
   * **مفيش ورقة من غير رقم** (٢٣ ديسمبر ٢٠٢٦، المراجع ٢٥٧).
   *
   * كان: مفيش بلوك محجوز ⇒ `null` ⇒ فاتورة محفوظة ومدفوعة برقم «مسودة»، والطباعة بتسأل «تطبع من
   * غير رقم؟» وتسمح. على جهاز محلي بالكامل مفيش بلوك ولا سيرفر، فالورقة كانت بتطلع بلا رقم.
   *
   * دلوقتي: الجهاز بيدّي رقم من سلسلة محلية بتزيد على الجهاز (`L-CS-00001`) — **البادئة `L`** عشان
   * ما تتلخبطش أبدًا مع أرقام السيرفر لو البلوك وصل بعدين.
   */
  if (!first) {
    const n = takeLocalNumber(userId, type);
    numberTrace("take:local", { type, number: n, key: LOCAL_KEY(userId), floor: numberFloor(userId), local: readLocal(userId) });
    return n;
  }
  // **الأرضية على مسار البلوك كمان**: رقم من بلوك السيرفر بيتكتب في الأرضية، فأي إصدار محلي بعده
  // ما ينزلش تحتيه.
  const floor = numberFloor(userId);
  const seq = Math.max(first.next, floor + 1);
  if (seq > first.last) {
    // البلوك خلص قبل الرقم المطلوب: بنكمّل من السلسلة المحلية (اللي بتحترم الأرضية).
    return takeLocalNumber(userId, type);
  }
  const rest = seq >= first.last ? blocks.slice(1) : [{ next: seq + 1, last: first.last }, ...blocks.slice(1)];
  writeBlocks(userId, rest);
  bumpFloor(userId, type, seq);
  const out = formatInvoiceNumber(type, seq, repCode);
  numberTrace("take:block", { type, number: out, seq, blockNext: first.next, blockLast: first.last, floor: numberFloor(userId) });
  return out;
}

/**
 * سلسلة أرقام محلية للجهاز: عدّاد لكل نوع، بيتحفظ على الجهاز، وما بيرجعش لورا أبدًا.
 * الرقم اللي اتدفع عليه ما بيتغيّرش، فالعدّاد بيمشي لقدام حتى لو فاتورة اتلغت.
 */
const LOCAL_KEY = (userId: string) => `inumbers-local-v1:${userId}`;

function readLocal(userId: string): Record<string, number> {
  try {
    const raw = store()?.getItem(LOCAL_KEY(userId));
    const v = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/**
 * **أرضية الأرقام: الرقم ما ينقصش أبدًا** (٢٥ ديسمبر ٢٠٢٦، vc287 — طلب مينا).
 *
 * المراجع شاف مرتجع ماخد 00024، اتمسح، والفاتورة اللي بعده خدت 00024 تاني. القاعدة: العدّاد بيمشي
 * لقدام بس. الأرضية دي بتتكتب مع كل رقم بيتصدر (محلي أو من بلوك السيرفر)، والإصدار الجاي بياخد
 * `max(الأرضية, العدّاد المحلي) + 1` — فحذف آخر مستند ما بيرجّعش الرقم.
 */
const FLOOR_KEY = (userId: string) => `inumbers-floor-v1:${userId}`;

function readFloor(userId: string): Record<string, number> {
  try {
    const raw = store()?.getItem(FLOOR_KEY(userId));
    const v = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** أعلى رقم اتاخد لنوع المستند ده (أو لأي نوع، لو `__seq`). */
/**
 * **أرقام المستندات المسترجعة بترفع العدّاد** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: مرتجع جديد خد 00005
 * وهو نفس رقم مرتجع مسترجع).
 *
 * العدّاد والأرضية بيتخزّنوا على الجهاز، والاسترجاع بيكتب المستندات بس — فالعدّاد يفضل على ٠ والرقم
 * الجديد يبدأ من ١ ويصطدم بأرقام موجودة. **رقم مستند مكرر في نفس الجهاز = مينا بيشاور على فاتورة
 * ويفتكرها تانية.** القاعدة: بعد أي استرجاع، أقصى رقم موجود في البيانات هو الأرضية — والعدّاد
 * المخزّن لو أقل منه، الأقصى يحكم.
 */
export function raiseNumberFloor(userId: string, numbers: Array<string | null | undefined>): number {
  let max = numberFloor(userId);
  for (const raw of numbers) {
    const digits = String(raw ?? "").match(/(\d+)\s*$/);
    if (!digits) continue;
    const seq = Number(digits[1]);
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  if (max <= 0) return max;
  try {
    const floor = readFloor(userId);
    floor["__seq"] = Math.max(Number(floor["__seq"]) || 0, max);
    store()?.setItem(FLOOR_KEY(userId), JSON.stringify(floor));
    const counters = readLocal(userId);
    counters["__seq"] = Math.max(Number(counters["__seq"]) || 0, max);
    store()?.setItem(LOCAL_KEY(userId), JSON.stringify(counters));
  } catch {
    /* التخزين رفض: الأرضية هتتعوّض من العدّاد */
  }
  return max;
}

export function numberFloor(userId: string, type?: InvoiceType): number {
  const floor = readFloor(userId);
  const all = Object.values(floor).map((v) => Number(v) || 0);
  if (!type) return Math.max(0, ...all, Number(floor["__seq"]) || 0);
  return Math.max(Number(floor[type]) || 0, Number(floor["__seq"]) || 0);
}

function bumpFloor(userId: string, type: InvoiceType, seq: number): void {
  if (!Number.isFinite(seq) || seq <= 0) return;
  const floor = readFloor(userId);
  floor[type] = Math.max(Number(floor[type]) || 0, seq);
  floor["__seq"] = Math.max(Number(floor["__seq"]) || 0, seq);
  try {
    store()?.setItem(FLOOR_KEY(userId), JSON.stringify(floor));
  } catch {
    /* التخزين رفض: الأرضية هتتعوّض من العدّاد المحلي */
  }
}

function takeLocalNumber(userId: string, type: InvoiceType): string {
  const counters = readLocal(userId);
  /**
   * **رقم واحد مشترك لكل المستندات** (٢٤ ديسمبر ٢٠٢٦، ٣٣٦/٣٣٨): كل نوع كان ليه عدّاده، والشاشة
   * بتعرض آخر الأرقام بس (`invoiceNo` بتشيل البادئة) — ففاتورة ومرتجع وسند وعرض سعر وطلبية كلهم
   * طلعوا «00001» في نفس اليوم. العدّاد بقى واحد، وبيبدأ من أكبر رقم اتاخد قبل كده عشان ما يرجعش
   * لورا على جهاز فيه أرقام قديمة.
   */
  const previous = Math.max(
    Number(counters["__seq"]) || 0,
    ...Object.entries(counters).map(([k, v]) => (k === "__seq" ? 0 : Number(v) || 0)),
    // الأرضية: الرقم اللي اتصدر قبل كده ما بيرجعش تاني حتى لو المستند اتمسح.
    numberFloor(userId),
  );
  const next = previous + 1;
  counters["__seq"] = next;
  counters[type] = next;
  bumpFloor(userId, type, next);
  try {
    store()?.setItem(LOCAL_KEY(userId), JSON.stringify(counters));
  } catch {
    /* التخزين رفض: الرقم ده لسه صالح للورقة اللي في إيده */
  }
  return formatInvoiceNumber(type, next, "L");
}

let refilling = false;

/**
 * Asks the server for another block when the device is running low. Runs in the background and never
 * throws: a failed or missing answer leaves the numbers it has, and the next call tries again.
 */
export async function refillNumbers(userId: string, reserve: (count: number) => Promise<{ first: number; last: number } | null>): Promise<void> {
  if (refilling || numbersLeft(userId) >= REFILL_BELOW) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  refilling = true;
  try {
    // In steps of the server's own limit, until the phone holds a whole block. A step that fails
    // keeps whatever was already reserved and stops: a phone with 400 numbers still prints, and the
    // next opportunity tops it up.
    for (let step = 0; step < Math.ceil(BLOCK_SIZE / RESERVE_STEP); step++) {
      if (numbersLeft(userId) >= BLOCK_SIZE) break;
      const block = await reserve(RESERVE_STEP);
      if (!block) break;
      addBlock(userId, block.first, block.last);
    }
  } catch (e) {
    // Offline or refused: the numbers it already has stay, and the next call tries again.
    // **بس مش في سر**: الرقم اللي مبيوصلش معناه فاتورة بتطبع من غير رقم، وكان الخطأ بيتشال هنا
    // وخلاص (مراجعة ١/١٠٠، ١٨ ديسمبر ٢٠٢٦). الشاشة بتسمع الحدث وبتقول للمستخدم.
    // **الإشعار من هنا مش من الشاشة**: شاشات تحويل العرض/الطلبية لفاتورة ما كانتش بتسمع الحدث،
    // والرسالة اللي كانت بتوصل نص إنجليزي خام من القاعدة. الرسالة عربية وواحدة، وبتظهر في أي شاشة
    // بتعمل فاتورة (مني، ١٨ ديسمبر ٢٠٢٦).
    /**
     * **الرسالة دي مش للوضع المحلي** (٢٣ ديسمبر ٢٠٢٦، ٣٠٨): البرنامج محلي بالكامل، والترقيم بيتولّد
     * على الجهاز (`takeInvoiceNumber`) والفاتورة بتاخد رقمها عادي — فالرسالة كانت بتقول للمستخدم
     * «فيه مشكلة» وهو شغال تمام. بتظهر بس لما الترقيم بيعتمد على السيرفر فعلًا.
     */
    if (!isLocalOnly()) toast.error(t("الترقيم مش متاح دلوقتي — الفاتورة هتتحفظ من غير رقم لحد ما الاتصال يرجع"));
  } finally {
    refilling = false;
  }
}

/**
 * Gives a number to every invoice that is already saved on the device and still has none: it was
 * saved before any block arrived. An edit is not a new invoice and keeps the number the server has.
 */
export function numberQueuedInvoices(userId: string, repCode?: string | null): number {
  // Without the member's rep code the number would not be the one the server writes for him, and the
  // server would refuse it. The invoice then keeps waiting for the server's own number instead.
  if (repCode === undefined) return 0;
  let given = 0;
  for (const q of readQueue(userId)) {
    if (q.kind === "update" || q.invoiceSent || q.invoice.number) continue;
    if (numbersLeft(userId) === 0) break;
    const number = takeInvoiceNumber(userId, q.invoice.invoice_type, repCode);
    if (!number) break;
    if (setQueuedNumber(userId, q.localId, number)) given += 1;
  }
  return given;
}

/**
 * The one call the app makes: number what is already waiting, then top the block up in the
 * background, then number anything that arrived while the block was being fetched. A save never
 * calls this and never waits for it.
 */
export async function ensureNumbers(
  userId: string,
  reserve: (count: number) => Promise<{ first: number; last: number } | null>,
  repCode?: string | null,
): Promise<void> {
  numberQueuedInvoices(userId, repCode);
  await refillNumbers(userId, reserve);
  numberQueuedInvoices(userId, repCode);
}
