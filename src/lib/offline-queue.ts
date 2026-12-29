import type { InvoiceItem, PaidPart } from "./types";
import { logActivity } from "./activity-log";
import { isLocalOnly, mayPush } from "./local-only";
import { DocumentDeadlineError, invoiceSendProblem, isDocumentDeadline, isNetworkFailure, isSessionProblem, rawProblem, withDeadline, cancelWhenOffline } from "./offline-errors";
import { yieldToUi } from "./sync-scheduler";
import { recordNumberChange, wasPrinted } from "./number-changes";

/** A lost connection is the normal case offline, not a failure worth putting on the card. */
import type { NewInvoice } from "./data";
import { activeCompanyId, cacheScope } from "./scope";
import { resolveBranchId } from "./branch-stamp";
import { withServerBranch } from "./branch-pin";
import { invalidateListMarks } from "./list-completeness";
import { lineTotalOf } from "./accounting";
import { openTraceEnabled, traceOpen } from "./open-trace";
import { noteLinesReview } from "./lines-review";
import { noteMirrorEvent } from "./mirror-log";

/**
 * Invoices saved with no connection wait here (localStorage, per user) and are sent
 * one by one, oldest first, when the connection returns. The server gives each new one its
 * real invoice number, totals and stock effect when it arrives.
 *
 * A NEW invoice and an EDIT to an existing one both queue. An edit carries the invoice's
 * server id and replaces any earlier edit of the same invoice, so an invoice is never sent
 * twice and only its last state reaches the server. Deletes still need a connection.
 */
export interface QueuedInvoice {
  localId: string;
  createdAt: number;
  /** The branch the invoice was made in. It is sent to the server in this branch, whichever is active by then. */
  branchId?: string;
  /** الشركة اللي الفاتورة اتعملت فيها — السيرفر بياخد الشركة من الجلسة وقت الإرسال. */
  companyId?: string;
  /** "create" (default) makes a new invoice; "update" changes the invoice named by invoiceId. */
  kind?: "create" | "update";
  /**
   * نوع الرفض لما يكون رفض منطقي مستحيل ينجح (مش شبكة ولا صلاحية مؤقتة). دلوقتي النوع الوحيد
   * `kind-switch`: السيرفر رفض تحويل نوع فاتورة محفوظة. ده اللي بيتشال تلقائيًا.
   */
  lastErrorKind?: string | undefined;
  /** The server invoice an edit changes. */
  invoiceId?: string;
  /**
   * The invoice as the server had it when the edit was queued: type, party, total and paid amount.
   *
   * The balances on the device move a queued edit by the difference between the two states, and they
   * read the first state from the invoice list. Offline that list may not hold the invoice at all
   * (it is old, or the list was never downloaded), and the edit then moved nothing: Mena saved a
   * purchase with 4,000 paid against 308.98 and the supplier's balance did not change. Keeping the
   * few numbers the difference needs makes the balance right whether or not the list has the row.
   */
  before?: { invoice_type?: string | null; party_id?: string | null; total?: number | string | null; paid_amount?: number | string | null };
  /** نسخة الفاتورة اللي الجهاز شافها وقت التعديل. السيرفر بيرفض التعديل المبني على نسخة قديمة. */
  updatedAt?: string | null;
  /** رقم الفاتورة وتاريخها: من غيرهم الصف المبني من الطابور بيطلع ورقة بلا رقم. */
  number?: string | null;
  date?: string | null;
  /**
   * فرق المخزون اللي التعديل ده بيعمله (٢٠ ديسمبر ٢٠٢٦).
   *
   * التعديل بيوصل السيرفر اللي بيعكس المخزون ويعيد تطبيقه، لكن على الجهاز مفيش حاجة كانت بتعدّل
   * الكمية المعروضة: الفاتورة الأصلية `stock_applied=true`، فتعديل ٣ → ٥ كان يخلي الفاتورة تقول
   * ٥ والمخزون يقول ١٠٠. الفرق بيتحسب وقت الحفظ وبيتطبّق على العرض لحد ما الطابور يفضى.
   */
  stockDelta?: Array<{ product_id: string; delta: number }>;
  invoice: NewInvoice;
  items: InvoiceItem[];
  /** محفوظة على الجهاز بس (شركة مستخدم واحد أو الفريق لسه ما وصلش) — مش مستنية إرسال. */
  local?: boolean;
  attempts: number;
  /** The reason in his words, shown on the invoice itself. */
  lastError?: string;
  /** What the server actually said, kept so a repeated failure can be read out and reported. */
  lastErrorRaw?: string;
  /** How many times the server refused it. A connection that never answered does not count. */
  failures?: number;
  /**
   * Refused too many times to be worth another silent try: it stops retrying by itself and waits for
   * him, with its reason on the invoice. Without this an invoice the server will never take keeps
   * saying «بيحاول تاني لوحده» forever and nobody ever finds out why.
   */
  stuck?: boolean;
  /**
   * When this entry may be tried again. A refusal sets it further out each time (backoff), so a
   * server that keeps saying no is not hammered; a lost connection leaves it empty and the next beat
   * picks the entry up immediately. It never stops the retries: an entry that is not due is skipped
   * this pass, not for good.
   */
  nextAttemptAt?: number;
  /**
   * A voucher queued beside the invoice by a build from before 11 December 2026, when money paid
   * above the total was kept off the invoice and written as its own payment. Nothing creates one any
   * more: the invoice carries the whole paid amount and the party's balance holds the excess as
   * credit. The field stays so an entry still sitting on an old phone sends what it promised instead
   * of losing that money.
   */
  extraPayment?: QueuedPayment;
  /** The invoice itself already reached the server; only the extra payment is left to send. */
  invoiceSent?: boolean;
  /**
   * The order this invoice was made from. The order is marked invoiced when the invoice lands, so a
   * sale made with no signal cannot be invoiced a second time from the same order.
   */
  orderId?: string;
  /** The quotation this invoice was made from, marked converted when the invoice lands. */
  quotationId?: string;
  /**
   * The split of what was paid, when this edit moved the paid amount. It is written on the invoice
   * after the update lands, the same way a saved edit writes it: an edit that only fixes a price
   * leaves the stored split alone, so it is absent here. Null clears it.
   */
  paidParts?: PaidPart[] | null;
}

export interface QueuedPayment {
  /**
   * The voucher's own id, made when the payment is queued. A retry sends the same id, so a payment
   * that already landed comes back instead of being recorded a second time.
   */
  id?: string;
  party_type: "customer" | "supplier";
  party_id: string | null;
  party_name: string | null;
  amount: number;
  notes: string | null;
  method?: string | null;
  reference?: string | null;
}

/**
 * The queue is kept per company as well as per user: an invoice typed in one company must never be
 * listed, counted or sent while the device is showing another company. Switching back finds it.
 */
const KEY = (userId: string) => `oqueue-v2:${userId}:${cacheScope(userId)}`;

/**
 * The save keys of invoices this phone deleted.
 *
 * The server's delete removes the invoice row and leaves the save key behind, so an entry that went
 * again under the same key came back as a brand new invoice. A key written here is never sent again,
 * whatever still holds it: it is dropped on read, and the flush stops retrying it.
 */
const DELETED_KEY = (userId: string) => `oqueue-deleted-v1:${userId}`;

export function readDeleted(userId: string): string[] {
  try {
    const v = JSON.parse(storage()?.getItem(DELETED_KEY(userId)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Writes the key down as deleted, so nothing can send it again. */
export function markDeleted(userId: string, localId: string): void {
  const keys = readDeleted(userId);
  if (keys.includes(localId)) return;
  keys.push(localId);
  // A phone that has been deleting for years does not need an endless list: the oldest keys are the
  // least likely to come back.
  storage()?.setItem(DELETED_KEY(userId), JSON.stringify(keys.slice(-500)));
}

export function isDeleted(userId: string, localId: string): boolean {
  return readDeleted(userId).includes(localId);
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function parseQueue(text: string | null): QueuedInvoice[] {
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? (v as QueuedInvoice[]).filter((q) => q && q.localId && q.invoice && Array.isArray(q.items)) : [];
  } catch {
    return [];
  }
}

/**
 * Before companies, the queue lived under `oqueue-v1:<user>`. An invoice saved offline on a phone
 * that then updates sits there, and the per-company key would never find it: it would vanish from
 * the screen and never be sent. The first time the company is known, those entries move over, and the
 * old key is emptied so a second company can never pick them up.
 */
function adoptLegacyQueue(userId: string): void {
  const ls = storage();
  if (!ls) return;
  const scope = cacheScope(userId);
  /**
   * **الطابور ما يضيعش لما الشركة تبقى مش معروفة** (٢٥ ديسمبر ٢٠٢٦، مراجع vc305: ٧ صفوف في
   * `oqueue-v2` مش ظاهرين في أي قايمة ولا رصيد).
   *
   * المفتاح `oqueue-v2:<user>:<company>`، والنقل من `none` للشركة موجود — لكن **الاتجاه التاني
   * ماكانش موجود**: صفوف اتكتبت والشركة معروفة، وبعد الاسترجاع (أو مسح النطاق) الشركة بقت `none`
   * فالمفتاح اللي بيتقرا مبقاش هو اللي فيه الصفوف. الطابور مش بيتفرّغ (مفيش سيرفر)، فالصفوف تفضل
   * هناك للأبد — مش في قايمة، ولا في رصيد، ولا ليها زرار مسح.
   *
   * لما الشركة مش معروفة مفيش شركة نعزل عنها، فبنلم كل مفاتيح نفس المستخدم. لما تكون معروفة
   * العزل زي ما هو: `none` بس اللي بيتنقل.
   */
  const allKeys = (): string[] => {
    const out: string[] = [];
    try {
      for (let i = 0; i < ls.length; i += 1) {
        const k = ls.key(i);
        if (k && k.startsWith(`oqueue-v2:${userId}:`)) out.push(k);
      }
    } catch {
      /* a storage that refuses to list still reads the one key it is asked for */
    }
    return out;
  };
  if (scope === "none") {
    const keys = [`oqueue-v1:${userId}`, ...allKeys()];
    const unique = [...new Set(keys)].filter((k) => k !== KEY(userId));
    if (unique.length === 0) return;
    let moved: QueuedInvoice[] = [];
    const found: string[] = [];
    for (const k of unique) {
      const raw = ls.getItem(k);
      if (raw === null) continue;
      found.push(k);
      moved = moved.concat(parseQueue(raw));
    }
    if (found.length === 0) return;
    const current = parseQueue(ls.getItem(KEY(userId)));
    const have = new Set(current.map((q) => q.localId));
    const merged = [...current, ...moved.filter((q) => !have.has(q.localId))];
    ls.setItem(KEY(userId), JSON.stringify(merged));
    for (const k of found) ls.removeItem(k);
    return;
  }
  const keys = [`oqueue-v1:${userId}`, `oqueue-v2:${userId}:none`];
  let moved: QueuedInvoice[] = [];
  const found: string[] = [];
  for (const k of keys) {
    const raw = ls.getItem(k);
    if (raw === null) continue;
    found.push(k);
    moved = moved.concat(parseQueue(raw));
  }
  if (found.length === 0) return;
  const current = parseQueue(ls.getItem(KEY(userId)));
  const have = new Set(current.map((q) => q.localId));
  const merged = [...current, ...moved.filter((q) => !have.has(q.localId))];
  // Written first, old keys removed after: a failure in between leaves a copy, never a loss.
  ls.setItem(KEY(userId), JSON.stringify(merged));
  for (const k of found) ls.removeItem(k);
}

/**
 * **كتابة الطابور كما هو** (٢٥ ديسمبر ٢٠٢٦): الاسترجاع بيرجّع الشغل المعلّق اللي في الملف
 * (`_pending`)، ولازم يحطه في نفس الطابور اللي القراءة بتقرا منه.
 */
export function writeQueueRows(userId: string, rows: QueuedInvoice[]): boolean {
  if (!userId) return false;
  /**
   * **حارس البنود على مسار الكتابة المباشر** (٢٨ ديسمبر ٢٠٢٦).
   *
   * المسار ده بيكتب صفوف الطابور زي ما هي، وبيتنادى من **الاسترجاع** (`restore-local.ts:771`) لما
   * بيرجّع `_pending.invoices` من نسخة احتياطية. `assertInvoiceHasItems` كان في `enqueueInvoice` بس،
   * فأي صف في الملف `items` فيه فاضي كان بيتكتب على جهاز المستخدم زي ما هو — فاتورة بإجمالي وصفر
   * بند. القياس على ملف مينا: **٧٥ فاتورة بعد ٦ ديسمبر بلا بنود، كلها صفوف طابور (`L-`)، و٧٤ منهم
   * `local: true`**، وتواريخهم بتقع على أيام الاسترجاع (٢٠ · ٢٢ · ٢٤ ديسمبر).
   *
   * القاعدة: الصف الناقص **ما يتكتبش**، بيتسجّل باسمه في تقرير على الجهاز، والشاشة تقول للمستخدم
   * «N فاتورة في النسخة دي بلا بنود ومحتاجة مراجعة». السكوت هو اللي خلّى الرقم يفضل غلط شهر.
   */
  const accepted: QueuedInvoice[] = [];
  const rejected: Array<{ localId: string; number: string | null; total: number; count: number; reason: string }> = [];
  for (const row of rows) {
    const items = Array.isArray(row?.items) ? row.items : [];
    const head = row?.invoice as { subtotal?: number | null; total?: number | null; number?: string | null } | undefined;
    /**
     * **المعيار `subtotal` مش `total`** (٢٨ ديسمبر ٢٠٢٦، تصحيح الوالد): فاتورة إجماليها صفر بعد خصم
     * كامل مش عيب — بنودها موجودة والإجمالي صفر عن قصد. اللي عيب إن الإجمالي الفرعي (مجموع البنود)
     * أكبر من صفر ومفيش بند واحد.
     */
    const base = Number(head?.subtotal ?? head?.total) || 0;
    if (base > 0 && items.length === 0) {
      /**
       * **المستند بيتكتب معلّم، ما بيتشالش** (٢٨ ديسمبر ٢٠٢٦، تصحيح الوالد): الفاتورة بإجمالي وصفر
       * بند بتأثر على رصيد العميل، فرميها تغيير في فلوسه. بتتكتب زي ما هي، وبيتحط عليها
       * `items_missing` و`expected_subtotal`، وبتدخل تقرير «محتاجة مراجعة بنود».
       */
      rejected.push({
        localId: String(row?.localId ?? ""),
        number: head?.number ?? null,
        total: Number(head?.total) || 0,
        count: 0,
        reason: "بلا بنود",
      });
      // مفيش أي تغيير على الصف نفسه ولا على schema: المستند بيتكتب زي ما هو، والقايمة محلية.
      accepted.push(row);
      continue;
    }
    accepted.push(row);
  }
  if (rejected.length) {
    noteRejectedQueueRows(userId, rejected);
    /**
     * **قايمة مراجعة محلية** (٢٨ ديسمبر ٢٠٢٦): مفيش عمود جديد على `invoices`، والصفوف بتتخزن في
     * `lines-review-v1:<user>` زي `queue-rejected-rows-v1`. الشاشة بتقراها في أي وقت.
     */
    try {
      noteLinesReview(
        userId,
        rejected.map((r) => ({
          number: r.number,
          total: r.total,
          linesSum: 0,
          type: null,
          at: new Date().toISOString(),
          from: "restore" as const,
        })),
      );
    } catch {
      /* التقرير مساعد */
    }
    // **تحذير واحد مش ٢٠٠** (٢٨ ديسمبر ٢٠٢٦): سطر واحد بالعدد وأول ٥ أرقام، والباقي في التقرير.
    const names = rejected.slice(0, 5).map((r) => r.number ?? r.localId).join(" · ");
    console.warn(`[queue] ${rejected.length} صف بلا بنود اتكتب معلّم «محتاجة مراجعة» — ${names}${rejected.length > 5 ? " …" : ""}`);
  }
  return write(userId, accepted);
}

/** تقرير على الجهاز: صفوف طابور اترفضت لغياب بنودها — الشاشة بتقراه وتعرضه للمستخدم. */
const REJECTED_KEY = (userId: string) => `queue-rejected-rows-v1:${userId}`;

function noteRejectedQueueRows(
  userId: string,
  rows: Array<{ localId: string; number: string | null; total: number; count: number; reason: string }>,
): void {
  try {
    const s = storage();
    if (!s) return;
    const prevRaw = s.getItem(REJECTED_KEY(userId));
    const prev = prevRaw ? (JSON.parse(prevRaw) as { at?: number; rows?: unknown[] }) : null;
    const merged = [...((prev?.rows ?? []) as typeof rows), ...rows].slice(-200);
    s.setItem(REJECTED_KEY(userId), JSON.stringify({ at: Date.now(), rows: merged }));
  } catch {
    /* التقرير مساعد: فشل كتابته ما يوقفش الاسترجاع */
  }
}

/** صفوف اترفضت لغياب بنودها (للشاشة وللتتبّع). */
export function rejectedQueueRows(userId: string): Array<{ localId: string; number: string | null; total: number; count: number; reason: string }> {
  try {
    const raw = storage()?.getItem(REJECTED_KEY(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { rows?: unknown[] };
    return Array.isArray(parsed?.rows) ? (parsed.rows as never) : [];
  } catch {
    return [];
  }
}

/**
 * **حجم الطابور على الجهاز** (٢٦ ديسمبر ٢٠٢٦): الحفظ بيكتب الطابور كله في `localStorage` (متزامن)،
 * و`readQueue` بتفكّه ٣–٤ مرات في نفس الحفظ. على تليفون فيه طابور كبير ده وقت محسوس، وبنسجّله في
 * التتبع عشان الرقم يبان بدل ما يتخمّن. قياس بس.
 */
export function queueSizeChars(userId: string): number {
  try {
    return (storage()?.getItem(KEY(userId)) ?? "").length;
  } catch {
    return -1;
  }
}

/**
 * **بصمة الطابور** (٢٧ ديسمبر ٢٠٢٦): نص الطابور المخزّن زي ما هو، عشان أي حاجة بتكاش نتيجة مبنية
 * عليه تعرف إنه اتغيّر من غير ما تـparse. أي كتابة أو حذف بيغيّر النص، فالبصمة بتتغيّر معاه.
 */
export function queueRevision(userId: string): string {
  if (!userId) return "";
  try {
    const s = storage();
    if (!s) return "";
    return `${s.getItem(KEY(userId)) ?? ""}|${s.getItem(DELETED_KEY(userId)) ?? ""}`;
  } catch {
    return "";
  }
}

export function readQueue(userId: string): QueuedInvoice[] {
  try {
    adoptLegacyQueue(userId);
  } catch {
    /* a device that cannot move the entries still shows the ones it can read */
  }
  const all = parseQueue(storage()?.getItem(KEY(userId)) ?? null);
  const deleted = readDeleted(userId);
  if (!deleted.length) return all;
  const kept = all.filter((q) => !deleted.includes(q.localId));
  // A deleted invoice that was still sitting in the queue is taken out on read, so no screen shows it
  // and no flush can send it.
  if (kept.length !== all.length) storage()?.setItem(KEY(userId), JSON.stringify(kept));
  return kept;
}

/**
 * A flush pass writes the queue once per document. Every one of those writes used to fire
 * `oqueue-change`, and every screen listening rebuilds every party's balance on it: twenty queued
 * documents meant twenty full rebuilds in the middle of one pass. Inside a pass the event is held
 * back and fired once at the end, so the screens read the queue once and still see the last state.
 */
let quietWrites = 0;
/** A write happened inside a pass, so the end of the pass owes the screens one event. */
let quietPending = false;

function announceQueueChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("oqueue-change"));
}

/**
 * كتابة الطابور. **بترجّع false** لو التخزين رفض (localStorage اتملأ: ~٥ ميجا، وفاتورة ٢٠ سطر ≈ ٤
 * كيلو، يعني ~٥٠٠–٨٠٠ فاتورة معلّقة). قبل كده `setItem` كانت بترمي من غير ما حد يمسكها، فالاستثناء
 * كان بيطلع من `save()` **قبل** التوست وقبل التنقل: الشاشة تقف ساكتة والفاتورة تضيع (مراجعة ٦).
 */
function write(userId: string, q: QueuedInvoice[]): boolean {
  /**
   * **مفيش تخزين = مفيش حفظ** (٢٣ ديسمبر ٢٠٢٦، مينا: «ده فعلا بيحصل معايا أنا» — سند قبض اتطبع
   * واختفى بعد إعادة التحميل).
   *
   * كان `storage()?.setItem(...)` بـ`?.`: لو `localStorage` مش متاح (تخزين مقفول في الـWebView،
   * وضع خاص) الكتابة **ما كانتش بتحصل** والدالة ترجّع `true` — فالشاشة تقول «اتحفظت على الجهاز»،
   * وتقفل، والرقم بيتصرف، والمستند مش موجود.
   */
  const store = storage();
  if (!store) return false;
  let text: string;
  try {
    text = JSON.stringify(q);
    // نفس المحتوى: مفيش حاجة اتغيرت، فمفيش حدث — كل مستمع كان هيعيد بناء نفس الأرقام من نفس الصفوف.
    if (store.getItem(KEY(userId)) === text) return true;
    store.setItem(KEY(userId), text);
  } catch {
    return false;
  }
  if (quietWrites === 0) announceQueueChange();
  else quietPending = true;
  /**
   * **الكتابة بتبطّل «القايمة كاملة»** (٢٥ ديسمبر ٢٠٢٦): القايمة كانت فاكرة إنها كاملة بعد الاسترجاع
   * (١٢ فاتورة · ٤ سند)، فكل مستند جديد بيتكتب في الطابور وما بيظهرش. الطابور جزء من البيانات.
   */
  invalidateListMarks(userId);
  return true;
}

/**
 * الفاتورة زي ما هي (الطابور بيرجّعها كده من الأول، وكل النداءات القديمة بتقرا منها) + `stored`:
 * هل الكتابة على الجهاز نجحت فعلًا. `stored: false` معناها ذاكرة الجهاز اتملأت.
 */
export type EnqueueResult = QueuedInvoice & { stored: boolean };

/**
 * **فاتورة بلا بنود مش بتتحفظ** (٢٧ ديسمبر ٢٠٢٧، مينا: «مش عاوز الكلام ده يحصل تاني»).
 *
 * الدليل من نسخته: `L-CS-16726` في الطابور بـ`invoice_items: []` وإجمالي ١٠١٥، و٦٨ من ٨٧ صف
 * `pending` بلا بنود. الحارس هنا عند **نقطة الكتابة** نفسها، فمفيش مسار — زرار دفع، حفظ سريع،
 * إغلاق شاشة، استيراد — يقدر يكتب رأسًا بلا بنود. الفاتورة اللي إجماليها صفر (أو مسودة) مسموحة.
 */
export class InvoiceWithoutItemsError extends Error {
  constructor(readonly total: number) {
    super("الفاتورة فيها إجمالي ومفيهاش بنود — الحفظ اترفض");
    this.name = "InvoiceWithoutItemsError";
  }
}

export function assertInvoiceHasItems(invoice: { total?: number | null }, items: unknown[] | null | undefined): void {
  const total = Number(invoice?.total) || 0;
  const count = Array.isArray(items) ? items.length : 0;
  if (total > 0 && count === 0) throw new InvoiceWithoutItemsError(total);
}

/**
 * **حارس السطور** (٢٨ ديسمبر ٢٠٢٦، مراجع الفلوس: ٦٬٨٤٢ فاتورة إجماليها أكبر من مجموع بنودها بفرق
 * ٦٬٣٤٤٬٨٧٣٫٣٥ — والسطر بيسقط وقت الحفظ، مش وقت الاسترجاع).
 *
 * الحارس القديم كان بيسأل سؤال واحد: «فيه إجمالي ومفيش ولا بند؟». سطر من عشرة بيسقط كان بيعدّي.
 * ده بيسأل السؤال الصح: **مجموع البنود = الإجمالي قبل خصم الفاتورة؟**
 *
 * المقارنة على `subtotal` (مجموع البنود) مش على `total` (اللي فيه خصم الفاتورة والمصاريف)، والفرق
 * المسموح قرشين لكل بند (التقريب). أي فرق أكبر = سطر ضايع، والحفظ بيترفض قبل ما يوصل للتخزين.
 */
export class InvoiceLinesMismatchError extends Error {
  constructor(
    readonly subtotal: number,
    readonly linesSum: number,
    readonly count: number,
  ) {
    super("مجموع البنود مش مطابق لإجمالي الفاتورة — فيه سطر مش اتسجل، والحفظ اترفض");
    this.name = "InvoiceLinesMismatchError";
  }
}

export function assertLinesMatchSubtotal(
  invoice: { subtotal?: number | null; total?: number | null },
  items: unknown[] | null | undefined,
): void {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return; // الحارس التاني بيتعامل مع الفاضي
  const subtotal = Number(invoice?.subtotal);
  // الإجمالي الفرعي مش محسوب أو صفر: مفيش حاجة نقارن بيها، وما نرفضش حفظ سليم على رقم مش موجود.
  if (!Number.isFinite(subtotal) || subtotal === 0) return;
  const cents = (v: number) => Math.round(v * 100) / 100;
  const sum = list.reduce<number>((n, it) => n + lineTotalOf(it as Parameters<typeof lineTotalOf>[0]), 0);
  const allowed = 0.02 * Math.max(1, list.length);
  if (Math.abs(cents(subtotal) - cents(sum)) > allowed) {
    throw new InvoiceLinesMismatchError(subtotal, cents(sum), list.length);
  }
}

/**
 * **الإجمالي يتبع البنود بعد التعديل** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * المقاس على بيانات مينا: ٦٬٤٦٧ فاتورة إجماليها أكبر من مجموع بنودها (فرق ٦٬٠٢٥٬٩٧٣٫٨٧)، و٥٦
 * فاتورة في ديسمبر لوحدها. الحارس `assertLinesMatchSubtotal` كان على **الإنشاء بس**؛ مسار التعديل
 * (`enqueueInvoiceUpdate` و`foldEditIntoCreation`) كان بيكتب الإجمالي اللي على الشاشة مع بنود أقل.
 *
 * والفرضية اللي المالك بيسأل عنها: مينا بيعمل «مرتجع» بأنه يشيل البند من الفاتورة. فالرفض هنا
 * كان هيقفل عليه الطريقة اللي بيشتغل بيها. القاعدة دلوقتي: **البنود هي الحقيقة** — لو مجموعها
 * مش مطابق للإجمالي الفرعي، الإجمالي الفرعي بيتظبط على مجموعها، والإجمالي الكلي بيتحسب منه
 * (زائد المصاريف ناقص الخصم)، والسطر بيتسجل في سجل المرايا عشان يبان في الكشف إن الفاتورة اتعدّلت.
 *
 * مش بنلمس حاجة لو مفيش بنود (تعديل رأس بس)، ولا لو الإجمالي الفرعي صفر أو مش محسوب (مفيش حاجة
 * نقارن بيها)، ولا لو الفرق في حدود التقريب المسموح.
 */
export function alignTotalToLines<T extends { subtotal?: number | null; total?: number | null; discount?: number | null; extra_total?: number | null }>(
  invoice: T,
  items: unknown[] | null | undefined,
): T {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return invoice;
  const subtotal = Number(invoice?.subtotal);
  if (!Number.isFinite(subtotal) || subtotal === 0) return invoice;
  const cents = (v: number) => Math.round(v * 100) / 100;
  const sum = cents(list.reduce<number>((n, it) => n + lineTotalOf(it as Parameters<typeof lineTotalOf>[0]), 0));
  const allowed = 0.02 * Math.max(1, list.length);
  if (Math.abs(cents(subtotal) - sum) <= allowed) return invoice;
  const extras = Number(invoice.extra_total ?? 0) || 0;
  const discount = Number(invoice.discount ?? 0) || 0;
  const total = cents(sum + extras - discount);
  noteMirrorEvent({
    name: "align-total",
    reason: "items",
    before: cents(subtotal),
    after: sum,
    detail: `total ${Number(invoice.total ?? 0) || 0} → ${total} · ${list.length} lines`,
  });
  return { ...invoice, subtotal: sum, total };
}

export function enqueueInvoice(userId: string, invoice: NewInvoice, items: InvoiceItem[], now = Date.now(), key?: string, orderId?: string, quotationId?: string): EnqueueResult {
  assertInvoiceHasItems(invoice as { total?: number | null }, items);
  /**
   * **عدد البنود وقت دخول الطابور** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد). رقم واحد في `mirror-log-v1`،
   * واللي بيتصدّر في النسخة الاحتياطية — فأول فاتورة على جهاز مينا تقول البنود كانت موجودة هنا
   * ولا وصلت فاضية.
   */
  noteMirrorEvent({ name: "enqueue", reason: "items", after: items.length, detail: `total=${Number(invoice.total) || 0}` });
  assertLinesMatchSubtotal(invoice as { subtotal?: number | null; total?: number | null }, items);
  // الفرع من كل أدلة الجهاز، مش من نطاق الجلسة لوحده.
  const queuedBranch = resolveBranchId(readQueue(userId));
  const entry: QueuedInvoice = {
    // A key from the screen keeps the same save key for a retry that already reached the server.
    localId: key ?? `L-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    // **الفاتورة محلية** (٢٠ ديسمبر ٢٠٢٦): بتفضل على الجهاز ومش بتتحسب «مستنية الإرسال».
    /**
     * **في الوضع المحلي الصف محفوظ، مش «مستني الإرسال»** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد): الوضع
     * المحلي مالوش سيرفر، فوسم الانتظار عمره ما هيتقفل والباب يفضل يقول «٢ لسه ما اترفعوش».
     * الميكانيزم نفسه شغال زي ما هو لما يكون فيه سيرفر.
     */
    ...(!isLocalOnly() && mayPush() ? {} : { local: true }),
    createdAt: now,
    /**
     * **الفرع بنفس احتياطيات السندات** (٢٨ ديسمبر ٢٠٢٦): `activeBranchId()` لوحدها كانت بترجّع
     * `null` على جهاز ضاع نطاقه، فالصف يتسجل بلا فرع (`pending.ts` بيكمّل `null`) والفاتورة
     * تختفي من كل شاشة وتقرير بيفلتر بالفرع. نفس الترتيب اللي في `stampBranch`.
     */
    ...(queuedBranch ? { branchId: queuedBranch } : {}),
    // **الشركة مع الفاتورة**: فاتورة اتعملت في شركة «أ» أوفلاين واتتبعت بعد التبديل لـ«ب» كانت
    // تتكتب على «ب»، لأن السيرفر بياخد الشركة من الجلسة وقت الإرسال (١٨ ديسمبر ٢٠٢٦).
    ...(activeCompanyId() ? { companyId: activeCompanyId() as string } : {}),
    /**
     * **الفاتورة المحلية ليها مالك** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: صف 00006 في المخزن **مفيش فيه
     * `created_by` خالص**). `rowVisibleToRep` بترجّع `false` لأي صف بلا مالك لما فلترة المندوب شغالة،
     * وعلى جهاز نضيف الدور لسه مش معروف فبتفضل شغالة ⇒ الفاتورة مسجلة والرئيسية ما بتحسبهاش وبيع
     * اليوم ناقص. اللي بيحفظ هو صاحب الجهاز، فالصف ليه.
     */
    invoice: { ...invoice, created_by: (invoice as { created_by?: string | null }).created_by ?? userId } as typeof invoice,
    items,
    attempts: 0,
    ...(orderId ? { orderId } : {}),
    ...(quotationId ? { quotationId } : {}),
  };
  // The same key is the same save: parking it twice (before the request, and again after a failure)
  // must leave one entry, never two sends.
  const stored = write(userId, [...readQueue(userId).filter((q) => q.localId !== entry.localId), entry]);
  /**
   * **تتبّع الحفظ: اللي دخل مقابل اللي اتكتب** (٢٨ ديسمبر ٢٠٢٦): الشاشة بتحسب `subtotal` من نفس
   * مصفوفة البنود اللي بتتحفظ، فأي فرق بين مجموع اللي دخل ومجموع اللي في الطابور = السطر ضاع في
   * الكتابة، مش في الشاشة. السطر ده بيقول الرقمين في أول حفظ فيه فرق.
   */
  try {
    if (openTraceEnabled()) {
      const back = readQueue(userId).find((q) => q.localId === entry.localId);
      const before = Array.isArray(items) ? items : [];
      const after = Array.isArray(back?.items) ? (back!.items as InvoiceItem[]) : [];
      const cents = (v: number) => Math.round(v * 100) / 100;
      const sum = (list: InvoiceItem[]) => cents(list.reduce<number>((n, it) => n + lineTotalOf(it), 0));
      traceOpen("حفظ:بنود", `${before.length}→${after.length} سطر · مجموع ${sum(before)}→${sum(after)}`);
    }
  } catch {
    /* التتبّع ما يوقفش الحفظ */
  }
  /**
   * **الفاتورة بتتسجل في السجل من هنا** (٢٣ ديسمبر ٢٠٢٦، ٣٠٨): مسار الفاتورة مش `writeOrQueue`،
   * فكانت الحركة الأهم في البرنامج مش بتوصل لسجل الحركة أبدًا في الوضع المحلي.
   */
  logActivity("invoice", { number: invoice.number ?? null, payload: invoice });
  return { ...entry, stored };
}

/**
 * Gives a queued invoice the number it will keep, when it does not have one yet. Used when a block of
 * numbers arrives after the invoice was already saved on the device, so the copy waiting to be sent
 * carries the same number the paper shows. Never replaces a number that is already there.
 */
export function setQueuedNumber(userId: string, localId: string, number: string): boolean {
  const q = readQueue(userId);
  const i = q.findIndex((x) => x.localId === localId);
  const entry = q[i];
  if (!entry || entry.invoice.number) return false;
  q[i] = { ...entry, invoice: { ...entry.invoice, number } };
  write(userId, q);
  return true;
}

/** How long one queued invoice may take before the pass gives up on it and leaves it for the next
 *  one. Same rule as the other queue: a hung socket must not hold everything behind it. */
export const FLUSH_ENTRY_WAIT_MS = 60_000;

/**
 * Drops an edit of this invoice that has not been sent yet. Used when the invoice is deleted: the
 * edit is moot, and an edit that went out after the delete would be a change to a row that is gone.
 */
export function dropQueuedEdit(userId: string, invoiceId: string): boolean {
  const q = readQueue(userId);
  const next = q.filter((x) => !(x.kind === "update" && x.invoiceId === invoiceId));
  if (next.length === q.length) return false;
  write(userId, next);
  return true;
}

/**
 * Queues an edit to an invoice that already exists on the server. One entry per invoice: editing
 * the same invoice twice before the connection returns leaves the last state, not two sends.
 */

/**
 * **تعديل فاتورة موجودة على الجهاز بس** (٢٠ ديسمبر ٢٠٢٦).
 *
 * التعديل كان بيتسجّل صف `update` منفصل، والصف ده بيتطبّق **فوق صف من السيرفر** بس
 * (`applyQueuedInvoiceWrites` بيمشي على قايمة السيرفر، و`pendingAsInvoices` بتتخطى `kind === "update"`).
 * يعني فاتورة اتولدت على التليفون واتعدلت: التعديل يفضل في الطابور مش باين، والشاشة تعرض النسخة
 * القديمة (نقدي) — وبعد ٥ محاولات `sweepImpossibleEdits` يمسحه في السكوت.
 *
 * القاعدة دلوقتي: التعديل بيتكتب **في صف الإنشاء نفسه** (زي `replaceQueuedOrder` للطلبات). الصف
 * اللي في المخزن هو الفاتورة المعدّلة، ومفيش صف تعديل متبقي.
 */
export function foldEditIntoCreation(
  userId: string,
  invoiceId: string,
  invoice: NewInvoice,
  items: InvoiceItem[],
  paidParts?: PaidPart[] | null,
  number?: string | null,
  date?: string | null,
): boolean {
  invoice = alignTotalToLines(invoice, items);
  const queue = readQueue(userId);
  const at = queue.findIndex((q) => q.kind !== "update" && q.localId === invoiceId);
  if (at < 0) return false;
  const creation = queue[at]!;
  const next = [...queue];
  // **الرقم بيفضل مع الفاتورة** (٢٣ ديسمبر ٢٠٢٦، ٣٣١): التعديل بيستبدل حمولة صف الإنشاء بحمولة الشاشة،
  // والشاشة ما بتبعتش رقم في التعديل — فالفاتورة كانت تفقد رقمها وتتحوّل «مسودة» بعد أي تعديل،
  // والعدّاد بعدها يدّي نفس الرقم لمستند تاني.
  const numberKept = (invoice as { number?: string | null }).number ?? creation.invoice?.number ?? creation.number ?? null;
  next[at] = {
    ...creation,
    invoice: {
      ...(paidParts === undefined ? invoice : { ...invoice, paid_parts: paidParts }),
      ...(numberKept ? { number: numberKept } : {}),
    },
    items,
    ...(number && !creation.number ? { number } : {}),
    ...(date && !creation.date ? { date } : {}),
    // أول ما يتبعت في أول دورة.
    nextAttemptAt: 0,
    // فرق المخزون بتاع الصف القديم ما بيتنقلش: صف الإنشاء بيحسب مخزونه من بنوده وقت الإرسال.
  } as unknown as QueuedInvoice;
  return write(userId, next);
}

/**
 * **ترحيل مرة واحدة**: صفوف `update` القديمة اللي ليها صف إنشاء على الجهاز بتتطوى فيه.
 *
 * لازم يشتغل **قبل** `sweepImpossibleEdits`: الصفوف دي متصنّفة `kind-switch` و«مستحيلة»، فالكنس
 * كان هيمسحها ويخلّي الفاتورة نقدي للأبد.
 *
 * - صف تعديل مالوش صف إنشاء مطابق **بيفضل زي ما هو** (مفيش مسح في السكوت).
 * - تشغيله مرتين ما بيطويش حاجة تانية (التانية بتلاقي صفر صفوف تعديل مطابقة).
 * - `stockDelta` بتاع التعديل **ما بيتنقلش**: صف الإنشاء بيحسب مخزونه من بنوده، ونقل الفرق كمان
 *   معناه خصم المخزون مرتين.
 */
export function foldQueuedUpdatesIntoCreations(userId: string): { folded: number } {
  const queue = readQueue(userId);
  const creations = new Map(queue.filter((q) => q.kind !== "update").map((q) => [q.localId, q]));
  let folded = 0;
  const next: QueuedInvoice[] = [];
  for (const row of queue) {
    if (row.kind !== "update") {
      next.push(row);
      continue;
    }
    const creation = creations.get(String(row.invoiceId ?? ""));
    if (!creation) {
      // مالوش صف إنشاء على الجهاز: بيفضل زي ما هو.
      next.push(row);
      continue;
    }
    creation.invoice = row.paidParts === undefined ? row.invoice : { ...row.invoice, paid_parts: row.paidParts };
    creation.items = row.items;
    if (row.number) creation.number = row.number;
    if (row.date && !creation.date) creation.date = row.date;
    creation.nextAttemptAt = 0;
    folded += 1;
  }
  if (folded) write(userId, next);
  return { folded };
}

export function enqueueInvoiceUpdate(
  userId: string,
  invoiceId: string,
  invoice: NewInvoice,
  items: InvoiceItem[],
  now = Date.now(),
  paidParts?: PaidPart[] | null,
  before?: QueuedInvoice["before"],
  stockDelta?: Array<{ product_id: string; delta: number }>,
  updatedAt?: string | null,
  number?: string | null,
  date?: string | null,
): QueuedInvoice {
  /**
   * الفاتورة دي لسه على الجهاز (مالهاش صف على السيرفر)؟ التعديل بيتكتب في صف الإنشاء نفسه، ومفيش
   * صف `update` جديد — الصف ده كان مستحيل يتطبّق أصلًا (٢٠ ديسمبر ٢٠٢٦).
   */
  // الإجمالي يتبع البنود بعد التعديل (٢٩ ديسمبر ٢٠٢٦): البنود هي الحقيقة.
  invoice = alignTotalToLines(invoice, items);
  if (foldEditIntoCreation(userId, invoiceId, invoice, items, paidParts, number, date)) {
    return readQueue(userId).find((q) => q.kind !== "update" && q.localId === invoiceId)!;
  }
  const entry: QueuedInvoice = {
    localId: `U-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    kind: "update",
    invoiceId,
    ...(before ? { before } : {}),
    ...(stockDelta && stockDelta.length > 0 ? { stockDelta } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(number ? { number } : {}),
    ...(date ? { date } : {}),
    /**
     * **الفاتورة المحلية ليها مالك** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: صف 00006 في المخزن **مفيش فيه
     * `created_by` خالص**). `rowVisibleToRep` بترجّع `false` لأي صف بلا مالك لما فلترة المندوب شغالة،
     * وعلى جهاز نضيف الدور لسه مش معروف فبتفضل شغالة ⇒ الفاتورة مسجلة والرئيسية ما بتحسبهاش وبيع
     * اليوم ناقص. اللي بيحفظ هو صاحب الجهاز، فالصف ليه.
     */
    invoice: { ...invoice, created_by: (invoice as { created_by?: string | null }).created_by ?? userId } as typeof invoice,
    items,
    attempts: 0,
    ...(paidParts === undefined ? {} : { paidParts }),
  };
  const rest = readQueue(userId).filter((q) => !(q.kind === "update" && q.invoiceId === invoiceId));
  write(userId, [...rest, entry]);
  return entry;
}

/** The edit waiting for this invoice, if any (the screens show the edited state from it). */
/**
 * The invoices whose edits are still on the device.
 *
 * The invoices list marks each of them, so a sheet already printed is not read as a line the books
 * already have: the mark is the only place he sees it without opening the invoice itself.
 */
export function queuedEditIds(queue: QueuedInvoice[]): Set<string> {
  const ids = new Set<string>();
  for (const q of queue) if (q.kind === "update" && q.invoiceId) ids.add(q.invoiceId);
  return ids;
}

export function queuedUpdateFor(queue: QueuedInvoice[], invoiceId: string): QueuedInvoice | undefined {
  return queue.find((q) => q.kind === "update" && q.invoiceId === invoiceId);
}

/** How many refusals make an invoice ask for him on its own card. It keeps retrying after that. */
export const MAX_SEND_FAILURES = 5;

/** The first wait after a refusal, and the longest wait it can grow to. */
export const RETRY_BASE_MS = 30_000;
export const RETRY_MAX_MS = 10 * 60_000;

/**
 * How long an entry waits after `failures` refusals: 30s, 60s, 2m, 4m, then 10m for good.
 *
 * The queue used to stop trying a refused entry for good after five refusals, and a slow network
 * that turned every attempt into a refusal left an edit sitting on the phone while the shop kept
 * selling — the invoice in the books stayed on its old lines and the paper said otherwise. Nothing
 * is ever dropped here: a refusal only says «not now, later», and later always comes.
 */
export function retryDelayMs(failures: number): number {
  const n = Math.max(Number(failures) || 1, 1);
  return Math.min(RETRY_BASE_MS * 2 ** (n - 1), RETRY_MAX_MS);
}

/** How long until the queue has something due again, or `null` when nothing is waiting. */
export function nextQueuedAttemptIn(userId: string): number | null {
  const queue = readQueue(userId);
  if (queue.length === 0) return null;
  const now = Date.now();
  let soonest = 0;
  for (const entry of queue) {
    const due = Number(entry.nextAttemptAt) || 0;
    if (due <= now) return 0;
    if (soonest === 0 || due - now < soonest) soonest = due - now;
  }
  return soonest;
}

export interface FlushResult {
  /** New invoices that reached the server. */
  sent: number;
  /** Edits to existing invoices that reached the server. */
  updated: number;
  /** Refused by the server: a real answer about this invoice, kept with its reason. */
  failed: number;
  /** Never reached the server (no connection, or an answer that never came): still queued, not a fault. */
  waiting: number;
  /** A device invoice number the server would not take was dropped, so the invoice goes again by itself. */
  repaired: number;
  /** Refused for the last time this pass: it has stopped retrying and is waiting for him. */
  stuck: number;
  remaining: number;
}

/**
 * A number the server will not accept on a sale that is otherwise fine. Dropping it costs a gap in
 * the numbering (which he accepted) and saves the invoice; leaving it parks a real sale behind
 * something he cannot see or fix.
 */
/** The entry with its error taken off, so the card stops saying something is wrong with it. */
function clearedOfError(q: QueuedInvoice): QueuedInvoice {
  const { lastError: _gone, ...rest } = q;
  return { ...rest, attempts: q.attempts + 1 };
}

/** The entry with the server's refusal on it, and the count that eventually stops the silent loop. */
function refused(q: QueuedInvoice, e: unknown): QueuedInvoice {
  const failures = (q.failures ?? 0) + 1;
  return {
    ...q,
    attempts: q.attempts + 1,
    failures,
    lastError: invoiceSendProblem(e),
    lastErrorRaw: rawProblem(e),
    // الرفض المنطقي بيتسجّل بنوعه: التحويل المرفوض مستحيل ينجح، فالسجل ده بيتشال تلقائيًا بدل ما
    // يقعد يعيد المحاولة للأبد (وكان بيجمّد البرنامج).
    lastErrorKind:
      (e as { name?: string } | null)?.name === "KindSwitchError"
        ? "kind-switch"
        : (e as { name?: string } | null)?.name === "StaleEditError"
          ? "stale-edit"
          : undefined,
    stuck: failures >= MAX_SEND_FAILURES,
    nextAttemptAt: Date.now() + retryDelayMs(failures),
  };
}

/** السيرفر رجّع الفاتورة زي ما كانت: النداء «نجح» والتعديل ما اتحفظش. */
class EditNotAppliedError extends Error {
  constructor() {
    super("السيرفر رجّع الفاتورة القديمة — التعديل ما اتحفظش، هيتبعت تاني");
    this.name = "EditNotAppliedError";
  }
}

const moneyOf = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

/**
 * هل التعديل وصل فعلاً؟ بنقارن اللي رجع من السيرفر باللي اتبعت، مش بس إن النداء ما رجعش خطأ.
 *
 * كان الطابور بيشيل سجل التعديل بمجرد إن النداء رجع بلا خطأ. لو `update_invoice` رجّعت الفاتورة زي ما
 * هي (RLS أو تريجر أو تعريف قديم على القاعدة)، مفيش خطأ → السجل يتشال → التعديل يضيع للأبد، والفاتورة
 * تفضل على السيرفر بنسختها القديمة. ده اللي كان بيخلي مينا يقول «أعمل تعديل ويرجع زي ما هو» (١٦
 * ديسمبر ٢٠٢٦). المقارنة على الإجمالي، وعدد البنود لو الرد جاي ببنوده.
 */
export function editReachedServer(
  sent: { invoice: { total?: unknown; subtotal?: unknown; invoice_type?: unknown }; items: Array<{ qty?: unknown }> },
  returned: unknown,
): boolean {
  if (!returned || typeof returned !== "object") return false;
  const back = returned as { total?: unknown; subtotal?: unknown; invoice_items?: unknown; invoice_type?: unknown };
  const sentTotal = moneyOf(sent.invoice.total);
  const backTotal = moneyOf(back.total);
  if (sentTotal === null || backTotal === null) return false;
  if (Math.abs(sentTotal - backTotal) > 0.005) return false;
  /**
   * **والنوع كمان** (٢٨ ديسمبر ٢٠٢٦): `update_invoice` ما بتكتبش `invoice_type` — النوع بيتغيّر بدالة
   * تانية. فلو التحويل ما نزلش، النداء بيرجع بلا خطأ بنفس الإجمالي، والسجل كان بيتشال من الطابور
   * والتعديل يضيع في السكوت والفاتورة تفضل آجل. النوع اللي رجع لازم يطابق اللي اتبعت.
   */
  const sentType = typeof sent.invoice.invoice_type === "string" ? sent.invoice.invoice_type : null;
  const backType = typeof back.invoice_type === "string" ? back.invoice_type : null;
  if (sentType && backType && sentType !== backType) return false;
  if (Array.isArray(back.invoice_items) && back.invoice_items.length !== sent.items.length) return false;
  return true;
}

/** The entry without the device number it was given, so the server numbers it itself. */
function withoutNumber(q: QueuedInvoice): QueuedInvoice {
  const { number: _n, ...invoice } = q.invoice;
  return { ...q, invoice: invoice as NewInvoice, attempts: q.attempts + 1 };
}

/**
 * The server complaining about the number the device gave the invoice, in any wording it uses.
 * The number is the app's idea, not his: a refused one is dropped and the invoice goes again by
 * itself, instead of parking a real sale on a message he cannot do anything about.
 */
const numberRefused = (e: unknown): boolean => {
  const err = e as { message?: unknown; code?: unknown } | null;
  const text = String(err?.message ?? (typeof e === "string" ? e : "") ?? "");
  if (/invoice number|invalid number|reserved range|number is not|رقم الفاتورة/i.test(text)) return true;
  // A number the server already used comes back as a plain duplicate, with no mention of numbering:
  // 23505 on the invoice's number. Either way the number is the app's idea, not his, and it must not
  // wedge the invoice.
  return String(err?.code ?? "") === "23505" && /number|invoices/i.test(text);
};

/**
 * The server saying the invoice itself is gone: it was deleted, here or on another device, or the row
 * it points at no longer exists. Sending it again cannot succeed, and sending it under the same save
 * key is exactly what brought a deleted invoice back as a new one. The entry leaves the queue and its
 * key is written down as deleted.
 */
const goneForGood = (e: unknown): boolean => {
  const err = e as { message?: unknown; code?: unknown } | null;
  const text = String(err?.message ?? (typeof e === "string" ? e : "") ?? "");
  const code = String(err?.code ?? "");
  // The database's delete guard answers with «INVOICE_DELETED: <client_id>» and errcode IN001.
  // The text is the anchor: a custom SQLSTATE is not guaranteed to survive as a fixed HTTP status,
  // so the code only confirms. No general match on «not found» or «محذوف»: that could take a real,
  // unsent sale off the queue, and a sale lost without a word is the worst thing this app can do.
  return /^\s*INVOICE_DELETED:/.test(text) || code === "IN001";
};

/**
 * Where a fresh number comes from when the server refuses the one the device picked: the next number
 * in the device's own reserved block, and a new block when that block is spent. Supplied by the app,
 * which owns the block and the server call that reserves another.
 */
export interface NumberSupply {
  next: (invoice: NewInvoice) => string | null;
  reserve: () => Promise<void>;
}

/** Sends queued invoices oldest first. Stops at the first network failure; a rejected invoice is kept with its error. */
export async function flushQueue(
  userId: string,
  send: (inv: NewInvoice, items: InvoiceItem[], localId: string, payment?: QueuedPayment) => Promise<unknown>,
  isOnline: () => boolean = () => (typeof navigator === "undefined" ? true : navigator.onLine),
  sendPayment?: (p: QueuedPayment) => Promise<unknown>,
  sendUpdate?: (id: string, inv: NewInvoice, items: InvoiceItem[], paidParts?: PaidPart[] | null, expected?: string | null) => Promise<unknown>,
  numbers?: NumberSupply,
): Promise<FlushResult> {
  /**
   * **الفاتورة ما بتتبعتش في الوضع المحلي** (٢٠ ديسمبر ٢٠٢٦): الفواتير مش بتعدّي على `writeOrQueue`،
   * فهي كانت لسه بتتبعت وتتعاد وتتحسب «مستنية الإرسال» وتطلع بانر الرفض — وهي المستند اللي بيتعمل
   * طول اليوم. الدورة بترجع من غير ما تبعت أي حاجة، والصفوف بتفضل على الجهاز زي ما هي.
   */
  if (!mayPush()) return { sent: 0, updated: 0, failed: 0, waiting: readQueue(userId).length, ...({} as Record<string, never>) } as FlushResult;
  let queue = readQueue(userId);
  let sent = 0;
  let updated = 0;
  let failed = 0;
  let waiting = 0;
  let repaired = 0;
  let stuck = 0;
  // Every change lands on the queue as it is on the device at that moment, never on the list this
  // pass started with. An invoice saved while the one before it is in the air is a new entry: a pass
  // that wrote its own stale list back would take that sale with it, and nothing would say so.
  const change = (edit: (list: QueuedInvoice[]) => QueuedInvoice[]) => {
    queue = edit(readQueue(userId));
    write(userId, queue);
  };
  quietWrites++;
  try {
  entries: for (const entry of [...queue].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!isOnline()) break;
    // Not due yet: a refusal set a wait that grows with every refusal. The entry is kept and tried
    // again when the wait is over — the queue never gives up on a document.
    if ((Number(entry.nextAttemptAt) || 0) > Date.now()) {
      waiting++;
      continue;
    }
    // السيرفر رفض المستند خمس مرات: مفيش محاولة تلقائية تانية.
    //
    // المستند اللي السيرفر بيرفضه مش هينجح بإعادة المحاولة، وكل محاولة بتحرّك حدث
    // `oqueue-change`، وكل الشاشات بتقرا الطابور من جديد وبتعيد حساب أرصدة كل العملاء من كل
    // المستندات — على بيانات مينا ده شغل ثقيل على الـmain thread، وبيحصل في أي شاشة حتى لو
    // الشاشة نفسها خفيفة (مينا، ١٧ ديسمبر: «فجأة يقف ما رضاش يدوس على أي حاجة» — ومرة في الإعدادات).
    // فالرفض بيسيب المستند مكانه بسببه، و«جرّب تاني» من الشاشة هو اللي يحرّكه.
    // أي مستند السيرفر رفضه خمس مرات — جديد أو تعديل — مايتحاولش تلقائيًا تاني.
    //
    // كان التعديل مستثنى (اختبار «طابور التعديل ما بيسكتش أبدًا»)، والنتيجة إن ١١ تعديل مرفوض
    // فضلوا بيحرّكوا الطابور كل ١٠ دقايق للأبد: كل محاولة بتطلق `oqueue-change`، وكل الشاشات
    // بتقرا الطابور وتعيد حساب أرصدة كل العملاء — يعني تجميد في أي شاشة، وده بالظبط اللي مينا
    // شكا منه (١٧ ديسمبر). الرفض الثابت مش هينجح بإعادة المحاولة، و«جرّب تاني» أو «شيل التعديل»
    // هما اللي بيحرّكوه.
    if (entry.stuck) {
      waiting++;
      continue;
    }
    // Between two documents the thread goes back to the screen (P56).
    await yieldToUi();
    // An edit needs the invoice's server id and an update call. Without one it waits rather than
    // going out as a new invoice, which would double what the customer owes.
    if (entry.kind === "update") {
      if (!sendUpdate || !entry.invoiceId) continue;
      try {
        const edited = await withDeadline(
          cancelWhenOffline(sendUpdate(entry.invoiceId, entry.invoice, entry.items, entry.paidParts, entry.updatedAt), isOnline),
          FLUSH_ENTRY_WAIT_MS,
        );
        if (edited === null) throw new DocumentDeadlineError("التعديل عدّى مهلته في الطابور — هيتعاد في الدورة الجاية");
        // النداء رجع بلا خطأ مش معناه إن التعديل اتحفظ: لازم اللي رجع يطابق اللي اتبعت، وإلا السجل
        // يفضل في الطابور بسبب واضح بدل ما التعديل يضيع في السكوت.
        if (!editReachedServer({ invoice: entry.invoice, items: entry.items }, edited)) throw new EditNotAppliedError();
        // An edit sends one thing: the invoice, with the whole paid amount on it. Money paid above
        // the total is not a second document — the invoice carries it and the party's balance holds
        // the excess as credit, so there is nothing else to send and nothing that can be recorded
        // twice when the same edit is saved again.
        if (entry.extraPayment && sendPayment) {
          // Only an entry queued by an older build carries one; it is sent so that money is not lost.
          const paid = await withDeadline(
            withServerBranch(entry.branchId, () => cancelWhenOffline(sendPayment(entry.extraPayment as QueuedPayment), isOnline), undefined, entry.companyId),
            FLUSH_ENTRY_WAIT_MS,
          );
          if (paid === null) throw new DocumentDeadlineError("السند عدّى مهلته في الطابور — هيتعاد في الدورة الجاية");
        }
        change((list) => list.filter((q) => q.localId !== entry.localId));
        updated++;
      } catch (e) {
        // A lost connection, or a session that needs signing in again, is not a refusal: the edit
        // stays queued and is tried again, with nothing on the card telling him his work is wrong.
        if (isNetworkFailure(e) || isSessionProblem(e)) {
          waiting++;
          change((list) => list.map((q) => (q.localId === entry.localId ? clearedOfError(q) : q)));
          break;
        }
        if (goneForGood(e)) {
          // The invoice this edit belongs to is not there any more: the edit has nowhere to go.
          markDeleted(userId, entry.localId);
          change((list) => list.filter((q) => q.localId !== entry.localId));
          continue;
        }
        failed++;
        const after = refused(entry, e);
        if (after.stuck) stuck++;
        change((list) => list.map((q) => (q.localId === entry.localId ? after : q)));
        // مهلة المستند نفسه ما توقفش الطابور: اللي بعده بيتجرب.
        if (isDocumentDeadline(e)) continue;
        if (!isOnline()) break;
      }
      continue;
    }
    // A number the server will not take is replaced and the invoice goes again right away: a number
    // the device picked can never be the reason a real sale sits unsent.
    let invoice = entry.invoice;
    // A number that went onto paper and was then replaced leaves the customer holding a sheet the
    // system no longer agrees with. When that happens the change is written down here, so the
    // invoice can say it out loud instead of changing number in silence.
    let paperNumber: string | null = null;
    attempts: for (let attempt = 0; ; attempt++) {
    try {
      if (!entry.invoiceSent) {
        // The entry id is the save key: if an earlier attempt already landed, this returns that invoice.
        const landed = await withDeadline(
          withServerBranch(entry.branchId, () => cancelWhenOffline(send(invoice, entry.items, entry.localId, entry.extraPayment), isOnline), undefined, entry.companyId),
          FLUSH_ENTRY_WAIT_MS,
        );
        if (landed === null) throw new DocumentDeadlineError("الفاتورة عدّت مهلتها في الطابور — هتتعاد في الدورة الجاية");
        if (paperNumber) {
          const to = String((landed as { number?: string } | null | undefined)?.number ?? invoice.number ?? "");
          recordNumberChange(userId, paperNumber, to);
        }
        // The payment went in the same call, so there is nothing left to send for this entry.
      } else if (entry.extraPayment && sendPayment) {
        // Older entries whose invoice went out before the payment did.
        const paid = await withDeadline(
          withServerBranch(
            entry.branchId,
            () => cancelWhenOffline(sendPayment(entry.extraPayment as QueuedPayment), isOnline),
            undefined,
            entry.companyId,
          ),
          FLUSH_ENTRY_WAIT_MS,
        );
        if (paid === null) throw new DocumentDeadlineError("السند عدّى مهلته في الطابور — هيتعاد في الدورة الجاية");
      }
      change((list) => list.filter((q) => q.localId !== entry.localId));
      // الفاتورة وصلت: العميل الجديد اللي في اسمها بقى موجود في القاعدة، والقوايم على الجهاز
      // لازم تسمع الخبر ده وتتقرا تاني.
      if (typeof window !== "undefined") window.dispatchEvent(new Event("oqueue-invoice-landed"));
      sent++;
      break attempts;
    } catch (e) {
      // The connection, or a session that expired, not the invoice. Nothing is wrong with the sale
      // and nothing is shown as wrong: it stays queued and the next beat tries again.
      if (isNetworkFailure(e) || isSessionProblem(e)) {
        waiting++;
        change((list) => list.map((q) => (q.localId === entry.localId ? clearedOfError(q) : q)));
        break entries;
      }
      // The invoice itself is gone on the server: no retry can bring it back, and a retry is what
      // used to make it reappear as a new invoice. It leaves the queue and its key is never reused.
      if (goneForGood(e)) {
        markDeleted(userId, entry.localId);
        change((list) => list.filter((q) => q.localId !== entry.localId));
        break attempts;
      }
      // The number the device picked is refused — invalid, outside the block, or already used by a
      // server-side save. Take the next free number from the device's own block and send it again on
      // the spot; reserve another block first when this one is spent. Only when no number can be had
      // does it count as a refusal, and then it says why.
      if (numberRefused(e) && invoice.number) {
        // The first number that actually went onto paper is the one the sheet in his hand carries.
        if (!paperNumber && wasPrinted(userId, invoice.number)) paperNumber = String(invoice.number);
        let fresh = numbers ? numbers.next(invoice) : null;
        if (!fresh && numbers) {
          await numbers.reserve();
          fresh = numbers.next(invoice);
        }
        if (fresh) {
          repaired++;
          invoice = { ...invoice, number: fresh };
          change((list) => list.map((q) => (q.localId === entry.localId ? { ...q, invoice, attempts: q.attempts + 1 } : q)));
          if (attempt < 2) continue;
        } else {
          // No number left anywhere: drop the number and let the server number it itself.
          repaired++;
          const dropped = withoutNumber(entry);
          invoice = dropped.invoice;
          change((list) => list.map((q) => (q.localId === entry.localId ? dropped : q)));
          if (attempt < 2) continue;
        }
      }
      failed++;
      const after = refused(entry, e);
      if (after.stuck) stuck++;
      change((list) => list.map((q) => (q.localId === entry.localId ? after : q)));
      // مهلة المستند نفسه مش شبكة فاصلة: الفاتورة اللي بعدها بتتجرب في نفس الدورة.
      if (isDocumentDeadline(e)) break attempts;
      if (!isOnline()) break entries;
      break attempts;
    }
    }
  }
  } finally {
    // One event for the whole pass, and never a stuck counter: the balances update after the last
    // document, not after each one.
    quietWrites = Math.max(quietWrites - 1, 0);
    if (quietWrites === 0 && quietPending) {
      quietPending = false;
      announceQueueChange();
    }
  }
  return { sent, updated, failed, waiting, repaired, stuck, remaining: queue.length };
}

/**
 * Tries a stuck invoice again by itself: the count and the reason are cleared, and the next beat
 * sends it. He presses this when he has fixed whatever the reason named.
 */
export function retryQueued(userId: string, localId: string): boolean {
  const q = readQueue(userId);
  const i = q.findIndex((x) => x.localId === localId);
  const entry = q[i];
  if (!entry) return false;
  const { lastError: _e, lastErrorRaw: _r, stuck: _s, nextAttemptAt: _n, ...rest } = entry;
  // His tap is the answer to the wait: the entry is due now, not after the backoff it had reached.
  q[i] = { ...rest, failures: 0, attempts: 0 };
  write(userId, q);
  return true;
}

export function removeQueued(userId: string, localId: string) {
  // Taking an invoice off the queue is the same statement as deleting it: it must never go out later.
  markDeleted(userId, localId);
  write(userId, readQueue(userId).filter((q) => q.localId !== localId));
}

/**
 * **شيل صفوف محلية بعد ما اتحوّلت نسخة جهاز** (٢٠ ديسمبر ٢٠٢٦) — من غير ما تتسجل «محذوفة».
 * `removeQueued` بيعمل `markDeleted`، وده بيخص **الحذف**: الفاتورة اللي اتشالت من الطابور عشان
 * اتحفظت على الجهاز مش فاتورة متمسوحة.
 *
 * بترجّع `false` لو التخزين رفض الكتابة — ساعتها الصفوف تفضل في الطابور زي ما هي (أمان).
 */
export function dropLocalQueued(userId: string, localIds: string[]): boolean {
  const ids = new Set(localIds);
  if (ids.size === 0) return true;
  return write(userId, readQueue(userId).filter((q) => !ids.has(q.localId)));
}

/* ---- تنظيف التعديلات المستحيلة ---- */

/** مفتاح سجل التعديلات اللي اتشالت، لكل مستخدم. */
const sweepKey = (userId: string) => `oqueue-sweeps-v1:${userId}`;

export interface EditSweepRow {
  at: number;
  invoiceId: string | null;
  /** رقم الفاتورة وقت الشيل — من غيره السجل بيقول «تعديل اتشال» من غير ما يعرف أنهي فاتورة. */
  number?: string | null;
  reason: string;
  /**
   * الفاتورة قبل التعديل وبعده، بالحقول اللي بتحرّك الرصيد — عشان أي سؤال «ليه الرقم اتغيّر؟»
   * يتجاوب من السجل بدل التخمين: الرصيد المعروض بيشيل أثر التعديلات المعلّقة، فلما تعديل يتشال
   * الرقم بيرجع لحالته من غير أي كتابة على السيرفر.
   */
  before?: { invoice_type?: string | null; party_id?: string | null; total?: number | null; paid_amount?: number | null } | undefined;
  after?: { invoice_type?: string | null; party_id?: string | null; total?: number | null; paid_amount?: number | null } | undefined;
}

/** سجل التعديلات اللي اتشالت تلقائيًا — عشان لو رجع يسأل «فين تعديلي» نلاقيه. */
export function readEditSweeps(userId: string): EditSweepRow[] {
  try {
    const raw = storage()?.getItem(sweepKey(userId));
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? (list as EditSweepRow[]) : [];
  } catch {
    return [];
  }
}

function noteEditSweeps(userId: string, rows: EditSweepRow[]): void {
  if (rows.length === 0) return;
  try {
    const all = [...readEditSweeps(userId), ...rows].slice(-200);
    storage()?.setItem(sweepKey(userId), JSON.stringify(all));
  } catch {
    /* السجل مساعدة، مش شرط للحذف */
  }
}

/**
 * بيشيل التعديلات اللي السيرفر رفضها رفضًا منطقيًا مستحيل ينجح.
 *
 * القاعدة اللي مينا حطها (١٧ ديسمبر): «أنا مش هعمل أي حاجة من عندي عشان تظبط لي الموضوع ده» — يعني
 * البرنامج ينضّف نفسه. والحالة الوحيدة الآمنة دلوقتي: `kind-switch`. `set_invoice_kind` بترفض
 * **قبل أي كتابة** (الفحوصات في أول الدالة)، فالفاتورة الأصلية ما اتلمستش وشيل السجل مش بيغيّر قرش.
 *
 * ومتعملهاش لأي سبب تاني: فشل شبكة أو صلاحية مؤقتة أو خطأ سيرفر عابر لازم يفضل بيعيد المحاولة.
 */
/**
 * هل السجل ده رفضه السيرفر رفضًا مستحيل ينجح؟
 *
 * السجلات القديمة (قبل 1.6.87) ما فيهاش `lastErrorKind`، فالتعرّف لازم يشتغل على النص المحفوظ كمان:
 *  - `lastErrorRaw` الإنجليزي اللي اتخزن وقت الرفض (`kind switch failed`)،
 *  - أو الرسالة العربية اللي بتتكتب دلوقتي (`مش بتتحول من نقدي لآجل`).
 * من غير كده الـ١١ سجل اللي عند مينا كانوا هيفضلوا في الطابور للأبد رغم إن الإصلاح اشتغل.
 */
export function isImpossibleEdit(q: QueuedInvoice): boolean {
  if (q.lastErrorKind === "kind-switch") return true;
  // نسخة قديمة: السيرفر بيرفضها كل مرة بنفس السبب، فإعادة الإرسال مش هتنجح. السجل بيتشال والسبب
  // بيتسجّل، والفاتورة الأصلية ما بتتمسحش.
  if (q.lastErrorKind === "stale-edit") return true;
  if (/اتعدلت على جهاز تاني/.test(String(q.lastErrorRaw ?? ""))) return true;
  if (/kind switch failed/i.test(String(q.lastErrorRaw ?? ""))) return true;
  return /مش بتتحول من نقدي لآجل/.test(String(q.lastError ?? ""));
}

export function sweepImpossibleEdits(userId: string): { removed: number; invoiceIds: string[] } {
  // **محلي بالكامل: مفيش حذف في السكوت** (٢٠ ديسمبر ٢٠٢٦). كان بيمسح تعديلات «مستحيلة» بعد ٥ محاولات
  // والفاتورة تفضل زي ما هي — يعني تعديل المستخدم يختفي من غير ما حد يقول.
  if (isLocalOnly()) return { removed: 0, invoiceIds: [] };
  // **تعديل ليه صف إنشاء على الجهاز ما بيتشالش**: الترحيل بيطويه في صف الإنشاء، والكنس بيسيبه.
  const localCreations = new Set(readQueue(userId).filter((q) => q.kind !== "update").map((q) => q.localId));
  const queue = readQueue(userId);
  const gone = queue.filter(
    (q) => q.kind === "update" && q.stuck && isImpossibleEdit(q) && !localCreations.has(String(q.invoiceId ?? "")),
  );
  if (gone.length === 0) return { removed: 0, invoiceIds: [] };
  const keep = queue.filter((q) => !gone.includes(q));
  write(userId, keep);
  noteEditSweeps(
    userId,
    gone.map((q) => ({
      at: Date.now(),
      invoiceId: q.invoiceId ?? null,
      number: q.number ?? null,
      reason: q.lastError ?? "kind switch failed",
      before: q.before
        ? {
            invoice_type: q.before.invoice_type ?? null,
            party_id: q.before.party_id ?? null,
            total: Number(q.before.total) || 0,
            paid_amount: Number(q.before.paid_amount) || 0,
          }
        : undefined,
      after: {
        invoice_type: q.invoice.invoice_type,
        party_id: q.invoice.party_id,
        total: Number(q.invoice.total) || 0,
        paid_amount: Number(q.invoice.paid_amount) || 0,
      },
    })),
  );
  return { removed: gone.length, invoiceIds: gone.map((q) => q.invoiceId ?? q.localId) };
}

/**
 * **الفاتورة اللي حركتها اتطبقت على `products.qty` بتتعلّم `stock_applied: true`**
 * (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: التخزين 2 · الكارت 312 · المخزون 3 لنفس الصنف).
 *
 * العرض بيجمع `products.qty` **+ حركة المستندات**، لأن حركات فواتير مينا القديمة **مش** متطبقة على
 * `qty` (`stock_applied` false على ١٠٬٧٣٠ فاتورة) — فشيل المستندات من العرض هيقلب أرقامه كلها.
 * اللي إحنا بنكتبه جديد بقى متطبق على `qty`، فلازم **ما يتضافش تاني**: بيتعلّم هنا، والعرض بيستبعد
 * أي مستند معلَّم.
 *
 * التعليم بيحصل **بعد** نجاح الكتابة فقط (شوف `applyStockForQueuedSave`).
 */
export function markQueuedStockApplied(userId: string, localId: string): boolean {
  if (!userId || !localId) return false;
  const q = readQueue(userId);
  const i = q.findIndex((x) => x.localId === localId);
  const entry = q[i];
  if (!entry) return false;
  q[i] = { ...entry, invoice: { ...entry.invoice, stock_applied: true } as typeof entry.invoice };
  write(userId, q);
  return true;
}
