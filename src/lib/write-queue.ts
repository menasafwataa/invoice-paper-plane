import { readSavedEntryNamed, writeOfflineEntryOnly } from "./offline-cache";
import { readQueue } from "./offline-queue";
import { partyHasDocuments, PartyHasDocumentsError, type PartyDocument } from "./party-docs";
import { clearPendingStockLog } from "./stock-log-mirror";
import { logActivity } from "./activity-log";
import { noteScreenCost } from "./screen-cost";
import { noteSyncId } from "./sync-id-map";
import { supabase } from "@/integrations/supabase/client";
import {
  NotAllowedError, addAdvance, addVisit, addWarehouse, cancelOrder, deleteCategoryRow, deleteInvoice, deleteOrder, deletePriceList,
  deletePromotion, deleteQuotation, deleteRow, removeMember, removeWarehouse, renameCompany, saveCheque, saveCompanyLogo,
  saveExpense, savePayment, savePriceList, saveSettings, setMemberRole, setNotifyThresholds, uploadLogo,
  collectCheque, deleteCheque, returnCheque,
  saveOrder, savePromotion, saveQuotation, setDefaultPriceList, setListPrice, setMemberTarget, setProductCategories, setProductQty, stockCountLanded,
  setProductStopped, transferStock, updateCheque, updateExpense, updatePayment, updateSalePrices, upsertCategory,
  saveStockMovement, uploadReceipt, upsertParty, upsertProduct, pushNotification,
} from "./data";
import { dropPendingReceipt, getPendingReceipt } from "./receipt-store";
import { dropPendingLogo, getPendingLogo } from "./pending-logo";
import { rememberLogoFile, setPendingLogo } from "./share";
import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { storedUserId } from "./auth-session";
import { mayPush } from "./local-only";
import { markPaymentSyncFailed, markPaymentSynced, rememberLocalPayment } from "./local-payments";
import { movementRow } from "./stock-movements";
import { cairoDay } from "./cairo-time";
import { currentUserId } from "./session";
import { settleLocalWrite } from "./save-deadline";
import { logBoundaryError } from "./boundary-log";
import { activeCompanyId } from "./scope";
import { resolveBranchId } from "./branch-stamp";
import { withServerBranch } from "./branch-pin";
import { DocumentDeadlineError, isDocumentDeadline, isNetworkFailure, isSessionProblem, withDeadline, cancelWhenOffline, isOfflineNow } from "./offline-errors";
import { yieldToUi } from "./sync-scheduler";
import { reverseLedgerForInvoice } from "./stock-ledger-store";
import type { StockMovement } from "./local-ledger";
import type { Cheque, Payment } from "./types";
import { runSheetImport } from "./sheet/run";
import type { SheetValues } from "./sheet/plan";
import type { SheetKind } from "./sheet/table";

// Every screen that saves decides "the connection is down" the same way.
export { isNetworkFailure };

/**
 * Receipts, expenses, advances, quotations, products and parties saved with no connection wait
 * here (localStorage, per user) and go in, oldest first, when the connection returns.
 *
 * Every new row gets its id on the device, before the first attempt. If an attempt reached the
 * server but its answer was lost, the retry hits the same id, the database says "already there"
 * (23505), and the entry is dropped: a retry can never make a second row.
 */
export type WriteOp =
  | { op: "payment"; args: Parameters<typeof savePayment>[0] }
  | { op: "payment_update"; args: { id: string; patch: Parameters<typeof updatePayment>[1] } }
  | { op: "payment_delete"; args: { id: string } }
  | { op: "expense"; args: Parameters<typeof saveExpense>[0]; receiptKey?: string }
  | { op: "expense_update"; args: { id: string; patch: Parameters<typeof updateExpense>[1] }; receiptKey?: string }
  | { op: "expense_delete"; args: { id: string } }
  | { op: "advance"; args: Parameters<typeof addAdvance>[0] }
  | { op: "quotation"; args: Parameters<typeof saveQuotation>[0] }
  | { op: "product"; args: { id: string | null; payload: Parameters<typeof upsertProduct>[1]; /** The quantity the item had before this edit, for the stock log. */ qtyBefore?: number | null } }
  | { op: "stock_movement"; args: Parameters<typeof saveStockMovement>[0] }
  | { op: "product_delete"; args: { id: string } }
  /** إيقاف صنف أو رجوعه للبيع: الصف بيفضل زي ما هو، اللي بيتغيّر عمود واحد. */
  | { op: "product_stop"; args: { id: string; stoppedAt: string | null; name?: string } }
  | { op: "party"; args: { kind: Parameters<typeof upsertParty>[0]; id: string | null; payload: Parameters<typeof upsertParty>[2] } }
  | { op: "party_delete"; args: { kind: Parameters<typeof upsertParty>[0]; id: string } }
  | { op: "visit"; args: Parameters<typeof addVisit>[0] }
  /**
   * A deleted invoice. The stock it moved is carried with it, taken at the moment he confirmed, so
   * the shelf goes back up on the device at once and stays right after a restart — the invoice row
   * itself is gone from the phone by then.
   */
  | { op: "invoice_delete"; args: { id: string; stock?: StockMovement[] } }
  /** A category deleted in a shop with no signal: its items go back to «بدون قسم» in the same tap. */
  | { op: "category_delete"; args: { id: string } }
  /** A price list deleted on the device. */
  | { op: "price_list_delete"; args: { id: string } }
  /** A quotation deleted on the device. */
  | { op: "quotation_delete"; args: { id: string } }
  /** A recorded order deleted on the device. */
  | { op: "order_delete"; args: { id: string } }
  /** A recorded order cancelled on the device: it keeps its place in the list, without the work. */
  | { op: "order_cancel"; args: { id: string } }
  /** The company's name, changed in a shop with no signal. */
  | { op: "company_name"; args: { companyId: string; name: string } }
  /** A member's role changed on the device. */
  | { op: "member_role"; args: { userId: string; role: Parameters<typeof setMemberRole>[1] } }
  /** A member removed on the device: the list drops him at once, the server hears later. */
  | { op: "member_remove"; args: { userId: string } }
  /** A company logo picked with no connection: the picture waits on the device until it can go up. */
  | { op: "logo"; args: { userId: string; companyId?: string | undefined } }
  /** The logo taken off on the device. */
  | { op: "logo_remove"; args: { userId: string; companyId?: string | undefined } }
  /** A promotion deleted on the device. */
  | { op: "promotion_delete"; args: { id: string } }
  /** A warehouse deleted on the device. */
  | { op: "warehouse_delete"; args: { id: string } }
  /** The owner's alert thresholds, typed in a shop with no signal. */
  | { op: "notify_thresholds"; args: { companyId: string; invoiceOver: number; discountPct: number } }
  /** A counted quantity from an approved stocktake: a shop with no signal is where counting happens. */
  | { op: "stock_count"; args: { id: string; qty: number; base?: number; warehouseId?: string | null } }
  /**
   * A sheet import taken on the device: the file is read and checked there, and the rows wait here
   * until the server can merge them. One entry, so the import is all of it or none of it.
   */
  | { op: "sheet_import"; args: { kind: SheetKind; rows: Array<{ row: number; values: SheetValues }> } }
  /** A cheque he took or wrote in a shop with no signal. */
  | { op: "cheque"; args: Parameters<typeof saveCheque>[0] }
  | { op: "cheque_update"; args: { id: string; patch: Parameters<typeof updateCheque>[1] } }
  /** Cleared at the bank: one payment (its id made here) and the cheque's state, in one entry. */
  | { op: "cheque_collect"; args: { cheque: Cheque; paymentId: string } }
  /** Bounced: the payment that cheque added comes back off, then the cheque reads «مرتجع». */
  | { op: "cheque_return"; args: { cheque: Cheque; paymentId?: string } }
  | { op: "cheque_delete"; args: { cheque: Cheque; paymentId?: string } }
  | { op: "promotion"; args: Parameters<typeof savePromotion>[0] }
  | { op: "price_list"; args: { name: string; id?: string } }
  /** Sale prices typed in bulk: the sheet is filled offline as often as not. */
  | { op: "sale_prices"; args: { prices: Record<string, number> } }
  | { op: "warehouse"; args: { name: string; memberId: string | null } }
  /** A customer order taken at his door with no signal: it must not be lost or asked of the server. */
  | { op: "order"; args: { id?: string; payload: Omit<Parameters<typeof saveOrder>[0], "id"> } }
  /** A category made or renamed in a shop with no signal. */
  | { op: "category"; args: { id: string | null; name: string } }
  /** Items moved to a category in one go. */
  | { op: "product_categories"; args: { ids: string[]; categoryId: string | null } }
  /** Which price list the company prices from: one flag, and the others come off with it. */
  | { op: "price_list_default"; args: { id: string } }
  /** One item's price inside a list, typed in a shop with no signal. */
  | { op: "list_price"; args: { listId: string; productId: string; price: number } }
  /** Stock moved between two warehouses on the device: the quantities move here first. */
  | { op: "transfer"; args: { from: string; to: string; productId: string; qty: number } }
  /** A rep's target for the month, set by the owner. */
  | {
      op: "target";
      args: { companyId: string; userId: string; month: string; target: number; pct: number; salary: number };
    };

export type QueuedWrite = WriteOp & {
  qid: string;
  clientId: string;
  createdAt: number;
  attempts: number;
  lastError?: string;
  /**
   * When this document may be tried again.
   *
   * The movement queue had no wait at all: a refused write was retried every 15 seconds for ever,
   * which is a phone that keeps asking the same question and never writes anything down. The wait
   * grows with every refusal, like the invoice queue (offline-queue.ts retryDelayMs).
   */
  nextAttemptAt?: number;
  /** It has been refused `WRITE_MAX_ATTEMPTS` times: it stops hiding and asks for him, with its reason. */
  stuck?: boolean;
  /**
   * **رفض دائم — الحركة مستنية تدخّل صاحبها** (٢٠ ديسمبر ٢٠٢٦).
   *
   * `NotAllowedError` (RLS رجّعت صفر صفوف) أو `42501` مش رفض هيعدّي لوحده: السيرفر مش هيغيّر رأيه
   * كل دقيقة. الحركة بتفضل في الطابور بالسبب، وما بتتعادش لوحدها (ممنوع دوامة إعادة محاولة على
   * رفض دائم)، وبتظهر في «المستندات المعلّقة» لحد ما صاحبها يدوس «جرّب تاني» أو يمسحها.
   */
  refused?: string;
  /**
   * **محلي بالكامل** (٢٠ ديسمبر ٢٠٢٦): الحركة محفوظة على الجهاز ومش هتتبعت. بتفضل في المخزن عشان
   * النسخة الاحتياطية تشيلها، وما بتتحسبش في «لسه ما اتبعتتش»، وما بيترميش لها بانر رفض.
   */
  local?: boolean;
  /**
   * **الصف اتطبّق على مخزن الجهاز** (٢٦ ديسمبر ٢٠٢٦): الفرق بين «متحفظ على الجهاز بس» (محتاج يتبعت
   * لما يبقى فيه سيرفر) و«متحفظ ومتطبّق» (الشاشات بتحسبه خلاص — إرساله تاني = حركة مكررة ورصيد
   * مضاعف). `clearLocalFlags` بتشيل علامة `local` من الأول بس، والتاني بيتشال من الطابور.
   */
  applied?: boolean;
  /** The branch it was made in; sent in this branch whichever is active by then. */
  branchId?: string;
  /** الشركة اللي الحركة اتعملت فيها — بتتبعت عليها مهما كانت الشركة النشطة وقت الإرسال. */
  companyId?: string;
  /**
   * **حركة قديمة من غير شركة مسجّلة** (١٩ ديسمبر ٢٠٢٦).
   *
   * الحركات اللي اتكتبت قبل ما `companyId` يتسجل مالهاش شركة، فبتتبعت على **الشركة النشطة وقت
   * الإرسال**. ما ينفعش نوقفها (شغل الناس هيتعلّق)، وما ينفعش نسكت (رقم بيتغيّر من غير ما حد يعرف)،
   * فبتتعلّم وتظهر بسطر واضح قبل ما تتبعت.
   */
  legacyScope?: boolean;
};

/**
 * الحركات اللي مالهاش `companyId` بتتعلّم `legacyScope` قبل ما تتفرج عليها الشاشة أو تتبعت.
 * دالة نقية: ما بتغيّرش اللي في التخزين، بترجّع قائمة جديدة.
 */
export function markLegacyScope(list: QueuedWrite[]): QueuedWrite[] {
  return list.map((w) => (w.companyId ? w : { ...w, legacyScope: true }));
}

/** The first wait after a refusal, and the longest it grows to. Same rhythm as the invoice queue. */
export const WRITE_RETRY_BASE_MS = 30_000;
export const WRITE_RETRY_MAX_MS = 10 * 60_000;
/** How many refusals make a movement ask for him. It keeps trying after that. */
export const WRITE_MAX_ATTEMPTS = 5;

export function writeRetryDelayMs(attempts: number): number {
  const n = Math.max(Number(attempts) || 1, 1);
  return Math.min(WRITE_RETRY_BASE_MS * 2 ** (n - 1), WRITE_RETRY_MAX_MS);
}

/** طابور الحركات، أو فاضي لو التخزين مش مقروء: الحركة تفضل بلا فرع بدل ما ترمي. */
function readWritesSafe() {
  try {
    return readWrites(storedUserId() ?? "");
  } catch {
    return [];
  }
}

export function stampBranch(): { branchId?: string; companyId?: string } {
  /**
   * **مفيش حركة تتسجل بلا فرع** (٢٦ ديسمبر ٢٠٢٦، بيانات مينا: ٤ فواتير و١٤ سند `branch_id = null`،
   * كلها من ٢٠ ديسمبر). `activeBranchId()` بتقرا الفرع من نطاق الجلسة؛ لو النطاق ضاع (استرجاع، تبديل
   * شركة، جلسة محلية) بترجع `null`، و`stampBranch` كانت بتحط `null` — فالمستند بيتحفظ بلا فرع، وشاشة
   * المورد اللي بتفلتر بالفرع ما بتشوفهوش، والرصيد يختلف بين شاشة وكشف حساب.
   *
   * الاحتياطي: أول فرع معروف على الجهاز للشركة الحالية (نفس النسخة اللي الشاشات بتقرا منها).
   */
  /**
   * **الاحتياطيات التلاتة في مكان واحد** (٢٨ ديسمبر ٢٠٢٦): الفرع النشط، وبعده أول فرع معروف على
   * الجهاز للشركة، وبعده آخر فرع مكتوب على مستند في نفس الطابور — نفس الترتيب للفواتير والسندات
   * (`branch-stamp.ts`)، عشان أي حركة على جهاز ضاع نطاقه ما تتسجلش بلا فرع.
   */
  const b = resolveBranchId(readWritesSafe());
  const c = activeCompanyId();
  // **الشركة بتتسجل مع الحركة**: السيرفر بياخد الشركة من الجلسة وقت الإرسال، فحركة اتعملت في
  // شركة «أ» أوفلاين واتتبعت بعد التبديل لـ«ب» كانت تروح لـ«ب».
  return { ...(b ? { branchId: b } : {}), ...(c ? { companyId: c } : {}) };
}

const KEY = (userId: string) => `owrites-v1:${userId}`;
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`);

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * آخر قراءة للطابور: نفس النص ⇒ **نفس المصفوفة**، ومن غير `JSON.parse` تاني.
 *
 * سببين، والاتنين مهمين (٢٠ ديسمبر ٢٠٢٦):
 * - **الأداء**: `readWrites` بقت بتتنادى وقت كل رسمة (الشاشات بتقرا الطابور عشان تعرض الرقم الصح
 *   قبل ما حدث `oqueue-change` يوصل). من غير الكاش، كل رسمة = parse للطابور كله.
 * - **المرجع الثابت**: `useSyncExternalStore` بيعيد الرسم لو `getSnapshot` رجّع مرجع جديد في كل
 *   نداء. المصفوفة المحفوظة هي نفسها ما دام النص ما اتغيّرش، فمفيش إعادة رسم لا نهائية.
 *
 * الكاش بيتبطّل لوحده: أي كتابة بتغيّر النص، والنص المختلف معناه parse جديد.
 */
const writesCache = new Map<string, { raw: string | null; rows: QueuedWrite[] }>();

export function readWrites(userId: string): QueuedWrite[] {
  /**
   * **مفيش طابور بلا مالك** (٢٧ ديسمبر ٢٠٢٦): المفتاح `owrites-v1:` (فاضي) طابور محدش بيقراه —
   * صف بيتكتب فيه = مستند اتحفظ وضاع. القراءة بترجّع فاضي، والكتابة تحت (في `writeQueuedRows`)
   * بترفض، فالنداء اللي معهوش مستخدم يفشل بصوت عالي بدل ما يكتب في الفراغ.
   */
  if (!userId) return [];
  try {
    const raw = store()?.getItem(KEY(userId)) ?? null;
    const hit = writesCache.get(userId);
    if (hit && hit.raw === raw) return hit.rows;
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const rows = Array.isArray(parsed) ? (parsed as QueuedWrite[]) : [];
    writesCache.set(userId, { raw, rows });
    return rows;
  } catch {
    return [];
  }
}

/**
 * كتابة الطابور كله. **بترجّع false** لو التخزين رفض (localStorage اتملأ). قبل كده الاستثناء كان
 * بيطلع من غير ما حد يمسكه، فالشاشة تقف ساكتة والحركة تضيع.
 */
/**
 * A pass writes the queue once per document, and every screen listening on `oqueue-change` rebuilds
 * every party's balance on it: ten queued vouchers meant ten full rebuilds inside one pass, each one
 * on the thread he is touching. Inside a pass the event is held back and fired once at the end, the
 * same way `offline-queue.ts` already does it (٢٠ ديسمبر ٢٠٢٦).
 */
let quietWrites = 0;
/** A write happened while the pass was quiet, so the end of the pass owes the screens one event. */
let quietPending = false;

function announceQueueChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("oqueue-change"));
}

/** The queue was written. Nothing changed ⇒ nothing to announce: every listener would rebuild the
 *  same numbers from the same rows. */
export function writeQueuedRows(userId: string, q: QueuedWrite[]): boolean {
  /**
   * **حارس المفتاح الفاضي** (٢٧ ديسمبر ٢٠٢٦): `storedUserId() ?? ""` في شاشة كانت بتكتب الصف في
   * `owrites-v1:` — مستند محفوظ في مفتاح محدش بيقراه، وبيختفي أول ما الشاشة تفتح تاني. الرفض هنا
   * مقصود: الحفظ اللي معهوش مالك **ما ينجحش**، والنداء اللي فوق بيقول للمستخدم إنه ما اتحفظش.
   */
  if (!userId) return false;
  let text: string;
  try {
    text = JSON.stringify(q);
    if (store()?.getItem(KEY(userId)) === text) return true;
    store()?.setItem(KEY(userId), text);
    if (store()?.getItem(KEY(userId)) !== text) return false;
  } catch {
    return false;
  }
  if (quietWrites === 0) announceQueueChange();
  else quietPending = true;
  return true;
}

const writeAll = writeQueuedRows;

/**
 * A queued voucher edit or delete names an existing row, so replaying it is safe: an edit sets the
 * same values again, and a delete of a row that is already gone counts as done (only on a replay,
 * so a refusal shown to someone online is still shown).
 */
export async function runWrite(w: WriteOp, clientId: string, replay = false, userId?: string): Promise<unknown> {
  switch (w.op) {
    case "payment_update": {
      const done = await updatePayment(w.args.id, w.args.patch);
      // An edited voucher is the same row with a new amount: the copies the device reads carry the
      // edit too, or the statement keeps printing the amount from before it.
      if (userId) await editLandedPayment(userId, w.args.id, (row) => ({ ...row, ...w.args.patch })).catch(() => undefined);
      return done;
    }
    case "payment_delete":
      try {
        const done = await deleteRow("payments", w.args.id);
        // A deleted voucher must leave the copies as well: the statement reads the party's own copy
        // first, and a row left in it is a receipt the man already cancelled.
        if (userId) await editLandedPayment(userId, w.args.id, () => null).catch(() => undefined);
        return done;
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "payment": {
      const row = await savePayment({ ...w.args, id: clientId });
      // السيرفر ما رجّعش الصف: إما الصلاحية بتمنع القراءة بعد الكتابة، أو الحفظ ما تمّش فعلًا.
      // قبل كده كنا بنشيل السجل من الطابور كأنه نجح، فالسند كان بيختفي من البرنامج بالكامل:
      // الرصيد بيرجع زي ما كان، والسند مش بيبان في «السندات» (بلاغ مينا، ١٨ ديسمبر).
      // `undefined` = السيرفر رجّع صفر صفوف بعد الحفظ. (`null` مش إشارة صلاحية: مسار المهلة بيرجّعه.)
      if (row === undefined) {
        throw Object.assign(new Error("السيرفر ما رجّعش السند بعد الحفظ — ممكن تكون صلاحية القراءة على جدول السندات"), {
          name: "NoRowBackError",
        });
      }
      // The voucher goes into the copy on the device before the entry that carried it is cleared.
      // Without this the phone held an empty voucher list after a receipt, and the account
      // statement with no connection worked out the balance without it.
      if (userId) {
        await rememberLandedPayment(userId, row).catch(() => undefined);
        // الصف بقى على السيرفر: الحالة «مترفع» والسند نفسه ما بيتغيّرش مكانه.
        await markPaymentSynced(userId, row as Payment).catch(() => undefined);
      }
      return row;
    }
    case "expense": {
      // الصورة بترتفع قبل الدورة (uploadQueuedReceipts) وبمسارها هنا. لو ما رفعتش بعد، المصروف بيتبعت
      // من غيرها وحركة تعديل بترجع ترفعها لوحدها — المصروف نفسه ما يتعلّقش بصورة.
      const saved = await saveExpense({ ...w.args, receipt_path: w.args.receipt_path ?? null, id: clientId });
      const queued = w as QueuedWrite & { receiptKey?: string };
      if (queued.receiptKey && !w.args.receipt_path && userId) {
        const savedId = (saved as { id?: string } | null | undefined)?.id;
        if (savedId) {
          writeAll(userId, [
            ...readWrites(userId),
            {
              op: "expense_update",
              args: { id: savedId, patch: {} },
              receiptKey: queued.receiptKey,
              qid: `W-${Date.now().toString(36)}-${clientId.slice(0, 4)}`,
              clientId,
              createdAt: Date.now(),
              attempts: 0,
              branchId: queued.branchId,
              companyId: queued.companyId,
            } as QueuedWrite,
          ]);
        }
      }
      return saved;
    }
    case "expense_update": {
      // المسار جاي من الرفع اللي قبل الدورة.
      return updateExpense(w.args.id, w.args.patch);
    }
    case "expense_delete":
    case "product_delete":
    case "party_delete": {
      const table = w.op === "expense_delete" ? "expenses" : w.op === "product_delete" ? "products" : w.args.kind;
      try {
        return await deleteRow(table as "expenses" | "products" | "customers" | "suppliers", w.args.id);
      } catch (e) {
        // A replay of a delete that already went through finds nothing left to delete.
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    }
    case "visit": return addVisit(w.args, clientId);
    // The log line is written with the change, so a count made in a shop with no signal leaves its
    // trace too - and the clientId makes a replay land on the same row.
    case "stock_movement": {
      const landed = await saveStockMovement({ ...w.args, id: clientId });
      // وصلت: علامة «مش متأكد» بتتشال من سجل الجهاز.
      void clearPendingStockLog(clientId);
      return landed;
    }
    case "stock_count": {
      // إعادة الإرسال بعد رد ضايع ما تطبّقش الجرد تاني: الفرق بيتحسب من الرقم اللي في القاعدة،
      // فتطبيقه مرتين بيبعّد الكمية عن الواقع بالفرق كله من غير أي رسالة. صف الحركة بيتكتب بنفس
      // معرّف الطابور، فوجوده دليل إن الجرد وصل.
      if (await stockCountLanded(clientId)) return;
      // الكمية والحركة في نداء واحد (`apply_stock_count`)، والفرق بيتخصم من المخزن اللي اتعدّ فيه:
      // الجرد على مستوى الشركة (أكثر من مخزن) بيروح دلو «من غير مخزن»، مش على الرئيسي.
      return setProductQty(w.args.id, w.args.qty, w.args.base, {
        warehouseId: w.args.warehouseId ?? null,
        clientId,
        reference: cairoDay(new Date()),
      });
    }
    case "cheque": return saveCheque(w.args, clientId);
    // Setting the same values again is harmless, so a replayed edit changes nothing.
    case "cheque_update": return updateCheque(w.args.id, w.args.patch);
    // The payment carries the id made when this was queued: a replay writes the same receipt.
    case "cheque_collect": return collectCheque(w.args.cheque, w.args.paymentId);
    // Taking the payment off twice is harmless: the second delete finds nothing to delete.
    case "cheque_return": return returnCheque(w.args.cheque, w.args.paymentId);
    // A delete replayed after an answer was lost finds no cheque left, which is done.
    case "cheque_delete":
      try {
        return await deleteCheque(w.args.cheque, w.args.paymentId);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "promotion": return savePromotion(w.args, w.args.id ? undefined : clientId);
    case "price_list": return savePriceList(w.args.name, w.args.id, w.args.id ? undefined : clientId);
    case "sale_prices": return updateSalePrices(w.args.prices).then(() => undefined);
    case "warehouse": return addWarehouse(w.args.name, w.args.memberId, clientId);
    case "category":
      return upsertCategory(w.args.id, w.args.name, w.args.id ? undefined : clientId).then(() => undefined);
    // Setting the same category again is harmless, so a replayed move changes nothing.
    case "product_categories": return setProductCategories(w.args.ids, w.args.categoryId).then(() => undefined);
    // The same flag set again on the same list is the same state, so a replay changes nothing.
    case "price_list_default": return setDefaultPriceList(w.args.id).then(() => undefined);
    case "list_price": return setListPrice(w.args.listId, w.args.productId, w.args.price).then(() => undefined);
    // The entry's own id is the server's request id: the same transfer sent again is answered as done
    // and moves nothing, so a retry whose answer was lost can never move the stock twice.
    case "transfer":
      return transferStock(w.args.from, w.args.to, w.args.productId, w.args.qty, clientId).then(() => undefined);
    // An upsert of the same numbers: a replay writes the same row.
    case "target":
      return setMemberTarget(w.args.companyId, w.args.userId, w.args.month, w.args.target, w.args.pct, w.args.salary).then(
        () => undefined,
      );
    case "order":
      return saveOrder(
        { ...w.args.payload, ...(w.args.id ? { id: w.args.id } : {}) },
        w.args.id ? undefined : clientId,
      ).then(() => undefined);
    case "invoice_delete":
      try {
        const done = await deleteInvoice(w.args.id);
        /**
         * **السجل بيتعكس مع الحذف** (٢٩ ديسمبر ٢٠٢٦): الفاتورة بتتشال من السيرفر والجهاز، وحركتها في
         * السجل لازم تتعكس — وإلا الرصيد المحسوب من الحركات يفضل ناقص بضاعة اترجعت. العكس بمفتاح
         * `:r` ومرة واحدة، فإعادة المحاولة ما بتضاعفش.
         */
        const ledgerUid = userId ?? storedUserId() ?? "";
        if (ledgerUid) void reverseLedgerForInvoice(ledgerUid, w.args.id).catch(() => undefined);
        return done;
      } catch (e) {
        // The invoice was already removed by the first attempt whose answer was lost.
        if (replay && /not found/i.test(String((e as Error)?.message ?? ""))) return;
        throw e;
      }
    // A delete replayed after an answer was lost finds nothing left to delete, which is done.
    case "category_delete":
      try {
        return await deleteCategoryRow(w.args.id);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "price_list_delete":
      try {
        return await deletePriceList(w.args.id);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "quotation_delete":
      try {
        return await deleteQuotation(w.args.id);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "order_delete":
      try {
        return await deleteOrder(w.args.id);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    // Setting the same status again is the same state, so a replayed cancel changes nothing.
    case "order_cancel": return cancelOrder(w.args.id);
    case "promotion_delete":
      try {
        return await deletePromotion(w.args.id);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "warehouse_delete":
      try {
        return await removeWarehouse(w.args.id);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    // Setting the same two numbers again is the same state, so a replay changes nothing.
    case "notify_thresholds":
      return setNotifyThresholds(w.args.companyId, w.args.invoiceOver, w.args.discountPct);
    case "logo": {
      // The picture itself waits in IndexedDB; the queue carries only whose it is. A logo replaced
      // before it went leaves the newer picture in place, and the older queued write finds it.
      const file = await getPendingLogo(w.args.userId, (w.args as { companyId?: string }).companyId);
      if (!file) return;
      const path = await uploadLogo(w.args.userId, file);
      // Keep the bytes for printing before dropping them from the waiting store.
      await rememberLogoFile(path, file);
      await saveCompanyLogo(path);
      await dropPendingLogo(w.args.userId, (w.args as { companyId?: string }).companyId);
      // The server now holds the picture the phone was printing from: the paper follows the path.
      setPendingLogo(null);
      return;
    }
    case "logo_remove":
      setPendingLogo(null);
      await saveCompanyLogo(null);
      // The account's own copy goes too: while it stays, the next settings load carries it back.
      await saveSettings({ logo_path: null });
      await dropPendingLogo(w.args.userId, (w.args as { companyId?: string }).companyId);
      return;
    case "company_name": return renameCompany(w.args.companyId, w.args.name);
    // Setting the same role again is the same state, so a replayed change moves nothing.
    case "member_role": return setMemberRole(w.args.userId, w.args.role);
    // Removing a member who is already gone (a replay) is the state we wanted.
    case "member_remove":
      try {
        return await removeMember(w.args.userId);
      } catch (e) {
        if (replay && e instanceof NotAllowedError) return;
        throw e;
      }
    case "advance": return addAdvance({ ...w.args, id: clientId });
    case "quotation": return saveQuotation(w.args, w.args.id ? undefined : clientId);
    case "product": {
      const saved = await upsertProduct(w.args.id, w.args.payload, w.args.id ? undefined : clientId);
      // **الرصيد ما بيتكتبش من شاشة الأصناف.** صنف جديد بكمية: بتتسجل معاه حركة **افتتاحية** بسبب
      // وتاريخ. تعديل صنف موجود: الكمية ما بتتغيّرش خالص (الرصيد بيتغيّر بجرد أو بفاتورة) — وكان
      // هنا سطر `manual` بيقول إن الكمية اتغيّرت وهي ما اتغيّرتش. (مين، ١٧ ديسمبر ٢٠٢٦)
      if (!w.args.id) {
        const id = (typeof saved === "string" ? saved : null) ?? clientId ?? "";
        const opening = Number((w.args.payload as { qty?: number }).qty) || 0;
        if (id && opening > 0) {
          const row = movementRow({ productId: id, before: 0, after: opening, kind: "opening", reference: null });
          if (row) await saveStockMovement({ ...row, id: clientId });
        }
      }
      return saved;
    }
    // A replay sets the same value again, so running it twice changes nothing.
    case "product_stop": return setProductStopped(w.args.id, w.args.stoppedAt);
    case "party": return upsertParty(w.args.kind, w.args.id, w.args.payload, w.args.id ? undefined : clientId);
    // The merge into the database stays the server's job, with the rules it already has; only the
    // waiting moved to the device. Running it twice writes the same rows, so a replay is harmless.
    case "sheet_import": return runSheetImport(w.args.kind, w.args.rows).then(() => undefined);
  }
}

/** The name a party's own vouchers are saved under. The statement reads this copy first. */
const partyPaymentsCopy = (partyId: string) => `party_payments:${partyId}`;

/**
 * The voucher the server wrote is put in the lists kept on the device, newest first, once.
 *
 * Two lists, because two screens read them: the whole company's vouchers, and the party's own. The
 * queue entry that carried the receipt is cleared the moment the server takes it, and the party's
 * list is read again afterwards - a read that on a weak link answers from the copy from before the
 * receipt. Writing the row the server returned into that copy is what keeps the receipt, and the
 * balance it moves, on the statement instead of coming back to the amount owed before it.
 */
async function rememberLandedPayment(userId: string, row: (Payment & { id?: string }) | undefined) {
  if (!row?.id) return;
  await editPartyCopy(userId, row.party_id, (list) => [row, ...list.filter((x) => x?.id !== row.id)]);
  const saved = await readOfflineEntry<Payment[]>("payments", userId);
  const rows = Array.isArray(saved) ? saved : [];
  await writeOfflineEntry(userId, "payments", {
    data: [row, ...rows.filter((x) => x?.id !== row.id)],
    savedAt: Date.now(),
    queryKey: ["payments"],
  });
}

/** Applies an edit to one voucher in the copies on the device; `null` removes it. */
async function editLandedPayment(userId: string, id: string, edit: (row: Payment) => Payment | null) {
  if (!id) return;
  const saved = await readOfflineEntry<Payment[]>("payments", userId);
  const rows = Array.isArray(saved) ? saved : null;
  const found = rows?.find((x) => x?.id === id);
  if (rows) {
    await writeOfflineEntry(userId, "payments", { data: changeRow(rows, id, edit), savedAt: Date.now(), queryKey: ["payments"] });
  }
  await editPartyCopy(userId, found?.party_id, (list) => changeRow(list, id, edit));
}

/**
 * One party's own vouchers on the device, edited only when the device already has that list.
 *
 * A copy made here from a single row would be a statement with one voucher and no history, so a
 * party the phone has never saved is left alone: the next read fills it properly.
 */
async function editPartyCopy(userId: string, partyId: string | null | undefined, edit: (rows: Payment[]) => Payment[]) {
  if (!partyId) return;
  const key = partyPaymentsCopy(partyId);
  const saved = await readOfflineEntry<Payment[]>(key, userId);
  if (!Array.isArray(saved)) return;
  await writeOfflineEntry(userId, key, { data: edit(saved), savedAt: Date.now(), queryKey: ["party_payments", partyId] });
}

/** One row of a device copy replaced, or taken out when the edit answers null. */
function changeRow(rows: Payment[], id: string, edit: (row: Payment) => Payment | null): Payment[] {
  const out: Payment[] = [];
  for (const row of rows) {
    if (row?.id !== id) {
      out.push(row);
      continue;
    }
    const next = edit(row);
    if (next) out.push(next);
  }
  return out;
}

/** نفس الـcast المستخدم في باقي الملفات: الأعمدة الجديدة مش في الأنواع المولّدة. */
const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/** هل الصف اللي السجل ده بيمثله موجود فعلًا على السيرفر؟ */
async function rowExists(entry: QueuedWrite): Promise<boolean> {
  // **الطرف بيتأكد باسمه** (١٩ ديسمبر ٢٠٢٦): قيد التكرار على الاسم (`customers_company_name_uidx`)
  // معناه إن نفس العميل موجود خلاص في نفس الشركة — الحركة وصلت، والهدف اتحقق. من غير الفحص ده
  // الحركة كانت تفضل في الطابور تعيد المحاولة للأبد وتطلع رسالة قاعدة بيانات إنجليزي على أي شاشة.
  if (entry.op === "party") {
    const name = String((entry.args as { payload?: { name?: string } }).payload?.name ?? "").trim();
    if (!name) return false;
    const { data } = await fromAny(entry.args.kind).select("id").ilike("name", name).limit(1);
    return Array.isArray(data) && data.length > 0;
  }
  if (entry.op !== "payment" && entry.op !== "expense" && entry.op !== "advance" && entry.op !== "quotation") return true;
  const table = entry.op === "payment" ? "payments" : entry.op === "expense" ? "expenses" : entry.op === "advance" ? "advances" : "quotations";
  const { data } = await fromAny(table).select("id").eq("id", entry.clientId).limit(1);
  return Array.isArray(data) && data.length > 0;
}

/**
 * رفض مش هيتغيّر بإعادة المحاولة: RLS رجّعت «صفر صفوف» (`NotAllowedError`)، أو القاعدة ردّت 42501.
 *
 * الفرق بينه وبين رفض الشبكة: الشبكة ممكن ترجع بعد دقيقة، لكن صلاحية/سياسة القاعدة ما بترجعش لوحدها.
 * ولو عيّناه غلط، أسوأ حاجة إن الحركة تستنى تدخّل بدل ما تعيد المحاولة — وده الأمان.
 */
export function isPermanentRefusal(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const code = (e as { code?: string }).code;
  if (code === "42501") return true;
  // `instanceof` جوه try: الموديول ممكن يكون مت mocked في حارس من غير الكلاس، و`instanceof`
  // على binding مش موجود بيرمي بدل ما يرجّع false.
  try {
    return e instanceof NotAllowedError;
  } catch {
    return false;
  }
}

const alreadyThere = (e: unknown) => (e as { code?: string } | null)?.code === "23505" && !/_name_|lower/i.test(String((e as { message?: string }).message ?? ""));
/**
 * **قيد تكرار على اسم طرف**: الاسم موجود في نفس الشركة. مش رفض حقيقي — السجل المطلوب موجود، بس
 * لازم نتأكد الأول (`rowExists`). الرسالة الخام بالإنجليزي ما توصلش للمستخدم في أي حال.
 */
const isPartyNameConflict = (e: unknown, entry: QueuedWrite) =>
  entry.op === "party" &&
  (e as { code?: string } | null)?.code === "23505" &&
  /_name_|lower/i.test(String((e as { message?: string }).message ?? ""));

/**
 * Saves now when online. When the connection is down (or drops mid-save) the write waits on the
 * device under its own id. A server refusal is NOT queued: it is thrown so the screen can say why.
 */
/**
 * **الصفوف اللي اتخزنت محلي ووقت الفريق مش معروف** (٢٠ ديسمبر ٢٠٢٦): لو الفريق قال بعدها إن الشركة
 * فيها أكتر من مندوب، العلامة بتتشال فترجع تتبعت — بدل ما تفضل محلية للأبد من غير ما حد يعرف.
 */
/**
 * **عدّاد تشخيصي مؤقت** (٢٦ ديسمبر ٢٠٢٦): كل `op` وكام صف لسه في الطابور في الوضع المحلي.
 * الهدف إنه يوصل صفر بعد ما الكتابة المحلية تروح مخزن الجهاز؛ الرقم ده هو اللي هيقول إيه اللي فضل
 * بدل التخمين. بيتشال بعد ما نوصل لصفر.
 */

/**
 * **كاتب محلي للأصناف والأطراف** (٢٦ ديسمبر ٢٠٢٦): الوضع المحلي كان بيستخدم الطابور كمخزن، فصف
 * الصنف أو الطرف بيفضل في `owrites-v1` للأبد، والعدّاد يتراكم، والنسخة الاحتياطية تشيله من الطابور
 * مش من المخزن.
 *
 * الشكل هنا **من مسار القراءة نفسه** (`read-all.ts`): نفس المفتاح (`products` · `customers` ·
 * `suppliers`)، ونفس الصف اللي `readAll` بيبنيه من الكتابة المعلّقة (`payload` + `id` + `created_at`)،
 * فالصف اللي بيتكتب محليًا هو نفسه اللي كان الشاشات هتشوفه من الطابور — مفيش ٩٠٪ صف.
 *
 * **`qty` ما بتتكتبش من هنا** (قاعدة مينا ١٧ ديسمبر): الرصيد بيتغيّر بحركة مسجّلة، مش بتعديل صنف.
 * و`false` معناها «ما اتعملش» — والصف بيفضل في الطابور بلا `applied`.
 */
async function applyLocalRow(
  userId: string,
  name: string,
  id: string,
  row: Record<string, unknown>,
): Promise<boolean> {
  try {
    const entry = await readSavedEntryNamed<Array<Record<string, unknown>>>(userId, name);
    const rows = Array.isArray(entry?.data) ? entry.data : [];
    const next = [row, ...rows.filter((r) => String(r?.["id"] ?? "") !== id)];
    await writeOfflineEntryOnly(userId, name, { data: next, savedAt: Date.now(), queryKey: [name] } as never);
    // **ما يتشالش قبل ما يتقرا**: نفس الصف لازم يرجع من المخزن.
    const back = await readSavedEntryNamed<Array<Record<string, unknown>>>(userId, name);
    return Array.isArray(back?.data) && back.data.some((r) => String(r?.["id"] ?? "") === id);
  } catch {
    return false;
  }
}

/**
 * صنف: upsert، بنفس شكل `readAll("products")`.
 *
 * **الكمية بتتخزن مع الصنف الجديد بس** (٢٨ ديسمبر ٢٠٢٦، قيم البوابة على بروفايل نضيف: الصنف اللي
 * الفورم بتاعه كان فيه ٢٠ اتكتب في `products` **بلا مفتاح `qty` خالص**، `hasOwnProperty("qty")`
 * = false، والشاشة تقول «الرصيد مش تسجل» — والـNaN اللي شافه وكيل Play جه من هنا).
 *
 * السبب: السطر كان بيشيل `qty` من الـpayload **على الإنشاء كمان** (تقليد لقاعدة السيرفر: «الرصيد
 * مش بيتكتب من شاشة الأصناف»). القاعدة دي صح **للتعديل** — الرصيد بيتغيّر بحركة مسجّلة — لكن الصنف
 * الجديد مفيش له حركة افتتاحية على الجهاز، فالكمية اللي كتبها صاحب المحل في الفورم كانت تضيع
 * بالكامل، والصنف يبدأ بلا رصيد أبدًا.
 *
 * القاعدة دلوقتي: **إنشاء** ⇒ الكمية اللي في الفورم هي الرصيد الافتتاحي وبتتخزن رقم. **تعديل** ⇒
 * ما بنكتبش `qty` (الرصيد بيتغيّر بجرد أو بفاتورة، مش بفورم الصنف).
 */
/**
 * **كتابة الجهاز بسقف — مفيش زرار «...» للأبد على شاشة الصنف** (٢٩ ديسمبر ٢٠٢٦).
 *
 * مينا وقف على شاشة صنف جديد والزرار على «...»، قفل البرنامج ورجع، والصنف ما اتحفظش خالص. المسار
 * كان بيستنى `applyLocalProduct` على الآخر: قراءة قايمة الأصناف، كتابتها، وقراءتها تاني للتأكيد —
 * تلات رحلات على IndexedDB مالهاش سقف. لو القاعدة مشغولة (تعمير البنود، مرآة فاتورة كبيرة، أو
 * معاملة مفتوحة من مسار تاني) النداء ما بيرجعش، والشاشة تفضل معلقة.
 *
 * القاعدة نفسها اللي في مسار الفاتورة (`LOCAL_WRITE_MS`): الكتابة العادية بتخلص في أقل من ٨٠٠
 * مللي. اللي يعدّي السقف **مش فشل** — الصف بيتحفظ في الطابور (تحت) فمفيش حاجة بتضيع، والكتابة
 * اللي في الخلفية لو خلصت بنجاح بتشيل الصف من الطابور، والشاشة ترجع تقول «اتحفظ» على طول.
 */
async function settleDeviceWrite(
  work: Promise<boolean>,
  userId: string,
  clientId: string,
  op: "product" | "party" | "payment",
): Promise<boolean> {
  const settled = await settleLocalWrite(work);
  if (settled === "done") return true;
  if (settled === "timeout") {
    void work
      .then((ok) => {
        // الكتابة لحقت نفسها: الصف مش محتاج يفضل في الطابور.
        if (ok && op === "product") dropQueuedProduct(userId, clientId);
      })
      .catch((e: unknown) => logBoundaryError(e, `device-write:${op}`));
    return false;
  }
  // فشل حقيقي: بيتسجل بالاسم، والصنف بيفضل في الطابور عشان المرة الجاية تحاول تاني.
  logBoundaryError(new Error(`the device write failed: ${op}`), `device-write:${op}`);
  return false;
}

async function applyLocalProduct(userId: string, w: { clientId?: string; createdAt: number; args?: unknown }): Promise<boolean> {  const a = (w.args ?? {}) as { id?: string | null; payload?: Record<string, unknown> };
  const id = String(a.id ?? w.clientId ?? "");
  if (!id) return false;
  const payload = (a.payload ?? {}) as Record<string, unknown>;
  const { qty, ...rest } = payload;
  const row: Record<string, unknown> = { ...rest, id, created_at: new Date(w.createdAt).toISOString() };
  /**
   * **الكمية ما تتمسحش من الصف** (٢٨ ديسمبر ٢٠٢٦، بوابة على `ae80f79a`: صنف بكمية ٢٠، تعديل
   * **الاسم بس** ⇒ `hasOwnProperty("qty")` بقى `false`).
   *
   * الصف بيتكتب بـ`applyLocalRow` اللي **بيستبدل الصف بالكامل** — فأي كتابة بلا `qty` (تعديل اسم،
   * تعديل سعر) كانت بتمسح الرصيد. والرصيد هو اللي الحركات بتتحسب عليه، فمسحه = الصنف يرجع صفر.
   *
   * القاعدة: الصف الجاي لو معه كمية ⇒ بتتكتب (وده اللي بيخلي حركة الفاتورة تتحرك). لو مش معه ⇒
   * **الكمية الموجودة بتفضل زي ما هي** بدل ما تتمسح.
   */
  const hasQty = qty !== undefined && qty !== null && String(qty).trim() !== "" && Number.isFinite(Number(qty));
  if (hasQty) {
    row["qty"] = Number(qty);
  } else {
    try {
      const entry = await readSavedEntryNamed<Array<Record<string, unknown>>>(userId, "products");
      const rows = Array.isArray(entry?.data) ? entry.data : [];
      const existing = rows.find((r) => String(r?.["id"] ?? "") === id);
      if (existing && existing["qty"] !== undefined) row["qty"] = existing["qty"];
    } catch {
      // مش قادرين نقرا القايمة: بنكتب الصف بلا كمية بدل ما نخترع رقم.
    }
  }
  return applyLocalRow(userId, "products", id, row);
}

/** طرف: عميل أو مورد حسب `kind`، بنفس شكل `readAll("parties")`. */
async function applyLocalParty(userId: string, w: { clientId?: string; createdAt: number; args?: unknown }): Promise<boolean> {
  const a = (w.args ?? {}) as { id?: string | null; kind?: string; payload?: Record<string, unknown> };
  const id = String(a.id ?? w.clientId ?? "");
  if (!id) return false;
  const supplier = a.kind === "suppliers";
  const name = supplier ? "suppliers" : "customers";
  return applyLocalRow(userId, name, id, {
    ...(a.payload ?? {}),
    id,
    clientId: w.clientId,
    party_type: supplier ? "supplier" : "customer",
    created_at: new Date(w.createdAt).toISOString(),
  });
}

/**
 * **صفوف الجرد والحركة: أثرها على الجهاز خلاص** (٢٧ ديسمبر ٢٠٢٧، قرار الوالد بعد قياس).
 *
 * في الوضع المحلي مفيش سيرفر، فدورة الإرسال ما بتبدأش أصلًا (`flushWrites` بترجع لو مش أونلاين)،
 * و`attempts` بيفضل **صفر للأبد** — ٤٠٩ جرد + ٣٥١ حركة من ٢١–٢٤ ديسمبر فضلوا في الطابور والعدّاد
 * بيقول «عالقة» رغم إن المخزون شايلهم (`pendingCountQuantities`).
 *
 * القاعدة: **تعليم مش مسح**. الصف بيفضل مكانه زي ما هو، وبيتعلّم `applied: true` عشان العدّاد
 * ما يعدّهوش شغل لسه مطلوب. القائمة **مقفولة** على `stock_count` و`stock_movement` بس — أي عملية
 * تانية ما بتتلمسش، لأن أثرها مش مضمون على الجهاز.
 *
 * أثر الجرد موجود لما يكون **آخر جرد للصنف** (رقمه هو اللي الشاشة بتعرضه) أو جرد أقدم اتجاوزه
 * جرد أحدث. وحركة `kind:"count"` هي سجل نفس الجرد، فأثرها موجود معاه.
 */
export function settleAppliedStockWrites(userId: string): number {
  if (!userId) return 0;
  const list = readWrites(userId);
  if (list.length === 0) return 0;
  const latest = new Map<string, number>();
  for (const w of list) {
    if (w.op !== "stock_count") continue;
    const at = Number(w.createdAt) || 0;
    const prev = latest.get(w.args.id);
    if (prev === undefined || at >= prev) latest.set(w.args.id, at);
  }
  let changed = 0;
  const next = list.map((w) => {
    if (w.op !== "stock_count" && w.op !== "stock_movement") return w;
    if ((w as { applied?: boolean }).applied) return w;
    if (w.op === "stock_movement" && (w.args as { kind?: string }).kind !== "count") return w;
    if (w.op === "stock_count") {
      const at = Number(w.createdAt) || 0;
      const newest = latest.get(w.args.id);
      // جرد أقدم من آخر جرد: متجاوَز. آخر جرد: رقمه هو المعروض. الحالتين أثرهما على الجهاز.
      if (newest !== undefined && at > newest) return w;
    }
    changed += 1;
    return { ...w, applied: true } as QueuedWrite;
  });
  if (changed === 0) return 0;
  if (!writeAll(userId, next)) return 0;
  return changed;
}

export function queuedByOp(userId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const w of readWrites(userId)) {
    const key = String((w as { op?: string }).op ?? "?");
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export function clearLocalFlags(userId: string): number {
  const list = readWrites(userId);
  const local = list.filter((w) => w.local);
  if (!local.length) return 0;
  /**
   * **المتطبّق بيتشال، والمش متطبّق بس هو اللي يتبعت** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد).
   *
   * كان كل صف محلي بيتشال منه العلم فيتبعت — بما فيهم صفوف **اتحسبت على الجهاز خلاص** (السند اللي
   * اتكتب في مخزن الشاشات). لو الشركة بقى فيها مندوب تاني، الحركة تتبعت بعد ما اتحسبت ⇒ سند/فاتورة
   * مكررة والرصيد والمخزون يتضاعفوا. دلوقتي: `applied` ⇒ الصف يتشال من الطابور؛ غير كده ⇒ العلم
   * يتشال ويتبعت زي الأول.
   */
  const applied = local.filter((w) => w.applied);
  const sendable = local.filter((w) => !w.applied);
  writeAll(
    userId,
    list
      .filter((w) => !w.applied)
      .map((w) => (w.local ? ({ ...w, local: false } as QueuedWrite) : w)),
  );
  return sendable.length + applied.length;
}

export async function writeOrQueueAll(writes: Array<WriteOp & { clientId?: string }>): Promise<{ saved: number; queued: number }> {
  if (writes.length === 0) return { saved: 0, queued: 0 };
  /**
   * **الدفعة بتتكتب مرة واحدة، مش صنف صنف** (٢١ ديسمبر ٢٠٢٦، مينا: «الحفظ واقف على جارٍ الحفظ»).
   *
   * كان بيلف على الأصناف وينده `writeOrQueue` لكل واحد، وكل نداء بيقرا **كل** الطابور ويكتبه من
   * الأول. جردة ٨٤ صنف = ٨٤ قراءة وكتابة لكامل الطابور على الـmain thread — ده اللي خلّى الحفظ
   * يعدّي العشرين ثانية ويعلّق. نفس عقد `writeOrQueue`: الحركة على الجهاز أولًا، والطابور بيسلّمها
   * في الخلفية — فمفيش سبب إن الدفعة تستنى الشبكة ولا تكتب الملف ٨٤ مرة.
   */
  if (mayPush()) {
    const uidBatch = storedUserId();
    if (!uidBatch) {
      // من غير مستخدم على الجهاز مفيش حفظ: نفس الرفض الصريح بدل «saved» كدبة.
      throw new Error("no signed-in user: the moves are not on the device");
    }
    const list = readWrites(uidBatch);
    const have = new Set(list.map((r) => r.clientId));
    const fresh: QueuedWrite[] = [];
    const stamp = stampBranch();
    for (let index = 0; index < writes.length; index += 1) {
      const w = writes[index];
      if (!w) continue;
      const clientId = w.clientId ?? newId();
      if (have.has(clientId)) continue;
      have.add(clientId);
      // السند بيتكتب على الجهاز الأول زي المسار الفردي: الشاشات بتقراه من هناك.
      if (w.op === "payment") {
        await rememberLocalPayment(uidBatch, {
          ...(w.args as unknown as Payment),
          id: clientId,
          /**
         * **السند المحلي بياخد فرع الجهاز** (٢٦ ديسمبر ٢٠٢٦، قياس على بيانات مينا: **١٤ سند** و**٥
         * فواتير** بـ`branch_id` فاضي). الكتابة نفسها مش دايمًا شايلة `branchId`، والكود كان بيحط
         * `null` — فالسند بيتسجل بلا فرع، وشاشة المورد اللي بتفلتر بالفرع ما بتشوفهوش، والرصيد
         * يختلف بين شاشة وكشف. `stampBranch()` بترجع فرع الجلسة، ولو ضاع ترجع أول فرع معروف
         * للشركة على الجهاز. `null` بقى آخر حل — لما الجهاز نفسه مش عارف فرعه.
         */
        branch_id: (w as { branchId?: string | null }).branchId ?? stampBranch().branchId ?? null,
          created_at: (w.args as Payment).created_at ?? new Date().toISOString(),
        } as Payment).catch(() => undefined);
      }
      fresh.push({
        ...w,
        qid: `W-${Date.now().toString(36)}-${index}-${clientId.slice(0, 4)}`,
        clientId,
        createdAt: Date.now(),
        attempts: 0,
        ...stamp,
      } as QueuedWrite);
    }
    if (fresh.length > 0 && !writeAll(uidBatch, withFreshRows(list, fresh))) {
      throw new Error("storage full: the moves are not on the device");
    }
    if (fresh.length > 0 && typeof window !== "undefined") window.dispatchEvent(new Event("oqueue-flush"));
    return { saved: 0, queued: fresh.length };
  }
  const uid = storedUserId();
  if (!uid) throw new Error("no signed-in user: the moves are not on the device");
  const list = readWrites(uid);
  const have = new Set(list.map((r) => r.clientId));
  const fresh: QueuedWrite[] = [];
  const stamp = stampBranch();
  writes.forEach((w, index) => {
    const clientId = w.clientId ?? newId();
    if (have.has(clientId)) return;
    have.add(clientId);
    fresh.push({
      ...w,
      qid: `L-${Date.now().toString(36)}-${index}-${clientId.slice(0, 4)}`,
      clientId,
      createdAt: Date.now(),
      attempts: 0,
      local: true,
      ...stamp,
    } as QueuedWrite);
  });
  if (fresh.length > 0 && !writeQueuedRows(uid, withFreshRows(list, fresh))) {
    throw new Error("storage full: the moves are not on the device");
  }
  return { saved: fresh.length, queued: 0 };
}

/**
 * **كل حفظ بيتقاس** (٢٢ ديسمبر ٢٠٢٦): مينا بيقول «الحفظ بياخد وقت» ومفيش رقم يقول كام. السطر ده
 * بيسجّل زمن الحفظ كله وأي عملية بطيئة جواه، في نفس سجل قياسات الشاشات.
 */
export async function writeOrQueue(w: WriteOp & { clientId?: string }): Promise<"saved" | "queued"> {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  try {
    const result = await writeOrQueueInner(w);
    // **السجل من نفس مكان الحفظ** (٢٣ ديسمبر ٢٠٢٦، ٣٠٨): الحركة اللي اتحفظت على الجهاز بتتسجل حتى
    // من غير شبكة — `activity_log` على السيرفر بيكتبه trigger، ومفيش سيرفر في الوضع المحلي.
    logActivity(w.op, (w as { args?: unknown }).args);
    return result;
  } finally {
    const took = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;
    // **كل حفظ بيتكتب، حتى السريع**: الرقم المطلوب هو الحفظ العادي واخد كام، مش البطيء بس.
    noteScreenCost("save", `حفظ ${Math.round(took)}ms · ${w.op}`);
  }
}

/**
 * **حزام الأمان في الطابور: طرف عليه مستندات ما يتشالش من مسار تاني** (٢٧ ديسمبر ٢٠٢٦).
 *
 * شاشة الأطراف بتفحص قبل الحذف (`party-docs.ts`)، بس الحذف بيدخل الطابور من مسار تاني كمان. الفحص
 * هنا على مستندات الجهاز نفسها: المحفوظ (`readSavedEntryNamed`) + اللي لسه في طابور الفواتير
 * (`readQueue`). القراءة اللي بتفشل ما بتمنعش الحذف (الشاشة فحصت خلاص) — بنرجع «مفيش مستندات»
 * بدل ما نرمي على المستخدم رفض مش مفهوم.
 */
async function partyDocumentsOnDevice(userId: string, partyId: string): Promise<boolean> {
  try {
    const saved = async (name: string): Promise<PartyDocument[]> => {
      const entry = await readSavedEntryNamed<Array<Record<string, unknown>>>(userId, name);
      return Array.isArray(entry?.data) ? (entry.data as PartyDocument[]) : [];
    };
    const [invoices, payments] = await Promise.all([saved("invoices"), saved("payments")]);
    let queued: PartyDocument[] = [];
    try {
      queued = readQueue(userId)
        .filter((q) => !!q?.invoice)
        .map((q) => ({ party_id: (q.invoice as { party_id?: string | null })?.party_id ?? null }));
    } catch {
      queued = [];
    }
    return partyHasDocuments(partyId, { invoices: [...invoices, ...queued], payments });
  } catch {
    return false;
  }
}

async function writeOrQueueInner(w: WriteOp & { clientId?: string }): Promise<"saved" | "queued"> {
  /**
   * **محلي بالكامل**: الحركة بتتحفظ على الجهاز وبتقف. مفيش طلب سيرفر، مفيش طابور إرسال، مفيش رفض.
   * الصف بيفضل في المخزن بعلامة `local` عشان النسخة الاحتياطية تشيله، وعدّاد «لسه ما اتبعتتش»
   * ما بيعدّهوش.
   */
  if (!mayPush()) {
    const localId = w.clientId ?? newId();
    /**
     * **من الجهاز، مش من الشبكة** (٢٠ ديسمبر ٢٠٢٦): `await currentUserId()` في مسار الحفظ كان بيسيب
     * زرار الحفظ على «...» — والوعد ده بيتحل بعد قراءة جلسة. `storedUserId()` بترجّع المستخدم من
     * التخزين فورًا، والحفظ ما بيستناش حاجة.
     */
    const uidLocal = storedUserId();
    /** السند اللي اتكتب في مخزن الشاشات فعلًا — الصف بتاعه ما يتبعتش تاني. */
    let appliedLocally = false;
    // نفس اللي بيعمله المسار العادي: السند بيتكتب في مخزن الجهاز اللي شاشاته بتقرا منه.
    /**
     * **الصنف والطرف بيتكتبوا على مخزن الجهاز دلوقتي** (٢٦ ديسمبر ٢٠٢٦): الطابور كان هو المخزن،
     * فالصف يفضل فيه للأبد. الكتابة هنا بنفس شكل القراءة، والعلامة `applied` بتتعلّم **بس** لو
     * الصف رجع مقروء من المخزن بعد الكتابة.
     */
    if (uidLocal && w.op === "product") {
      appliedLocally = await settleDeviceWrite(
        applyLocalProduct(uidLocal, { clientId: localId, createdAt: Date.now(), args: w.args }),
        uidLocal,
        localId,
        "product",
      );
    } else if (uidLocal && w.op === "party") {
      appliedLocally = await settleDeviceWrite(
        applyLocalParty(uidLocal, { clientId: localId, createdAt: Date.now(), args: w.args }),
        uidLocal,
        localId,
        "party",
      );
        } else if (uidLocal && w.op === "payment") {
      const paid = await settleDeviceWrite(
        rememberLocalPayment(uidLocal, {
          ...(w.args as unknown as Payment),
          id: localId,
          branch_id: (w as { branchId?: string | null }).branchId ?? null,
          // **اليوم اللي مينا اختاره للسند بيفضل** (٢٢ ديسمبر ٢٠٢٦): كان بيتكتب «النهاردة» دايمًا،
          // فسند بتاريخ قديم كان بيتحفظ بتاريخ تاني على الجهاز وبيبان في كشف الحساب في يوم غلط.
          created_at: (w.args as Payment).created_at ?? new Date().toISOString(),
        } as Payment).then(() => true),
        uidLocal,
        localId,
        "payment",
      );
      appliedLocally = paid;
    }
    // **مفيش مستخدم ⇒ مفيش حفظ**: الرجوع بـ«saved» من غير ما نكتب حاجة هو ضياع شغل بثقة زائفة.
    if (!uidLocal) throw new Error("no signed-in user: the move is not on the device");
    // حارس الحذف في الطابور: نفس قاعدة الشاشة، على مستندات الجهاز.
    if (w.op === "party_delete" && (await partyDocumentsOnDevice(uidLocal, String(w.args.id)))) {
      throw new PartyHasDocumentsError(String(w.args.id));
    }
    if (uidLocal && readWrites(uidLocal).some((r) => r.clientId === localId)) return "saved";
    /**
     * **المتطبّق ما يدخلش الطابور أصلًا** (٢٦ ديسمبر ٢٠٢٦): لو الصف اتكتب في مخزن الجهاز، مالوش لازمة
     * في `owrites-v1` — والطابور مش مخزن. ده اللي بيخلّي العدّاد يوصل صفر في الوضع المحلي. واللي
     * ما اتطبّقش (مالوش كاتب محلي) بيفضل في الطابور زي الأول، عشان البيانات ما تضيعش.
     */
    if (uidLocal && !appliedLocally) {
      const parked = writeAll(uidLocal, withFreshRows(readWrites(uidLocal), [
        { ...w, qid: `L-${Date.now().toString(36)}-${localId.slice(0, 4)}`, clientId: localId, createdAt: Date.now(), attempts: 0, local: true, ...(appliedLocally ? { applied: true } : {}), ...stampBranch() } as QueuedWrite,
      ]));
      if (!parked) throw new Error("storage full: the move is not on the device");
    }
    return "saved";
  }
  const clientId = w.clientId ?? newId();
  // Reading who is signed in must never be the reason a save fails: it answers from the device.
  const uid = await currentUserId();
  if (uid && readWrites(uid).some((r) => r.clientId === clientId)) return "saved";
  // The write is on the device first and the screen moves on at once; the queue sends it in the
  // background, retries it, and tells him when it has landed. Nothing here waits on the network.
  // What the device can know for itself is refused before it gets here (an invoice with returns is
  // refused at the tap), so the queue only carries writes that are his to make.
  if (uid) {
    // السند بيتكتب على الجهاز **قبل** أي كلام مع السيرفر: ده هو الحفظ. الطابور بعده مجرد مزامنة،
    // ولو المزامنة فشلت أو الطابور ضاع، السند موجود في القايمة ومحسوب في الرصيد.
    if (w.op === "payment") {
      await rememberLocalPayment(uid, {
        ...(w.args as unknown as Payment),
        id: clientId,
        branch_id: (w as { branchId?: string | null }).branchId ?? null,
        created_at: (w.args as Payment).created_at ?? new Date().toISOString(),
      } as Payment).catch(() => undefined);
    }
    const parked = writeAll(uid, withFreshRows(readWrites(uid), [{ ...w, qid: `W-${Date.now().toString(36)}-${clientId.slice(0, 4)}`, clientId, createdAt: Date.now(), attempts: 0, ...stampBranch() } as QueuedWrite]));
    // التخزين رفض: الحركة **مش** على الجهاز. بنقولها صريح بدل ما نرجّع «queued» كدبة.
    if (!parked) throw new Error("storage full: the move is not on the device");
    if (typeof window !== "undefined") window.dispatchEvent(new Event("oqueue-flush"));
    // **الطابور هو المُرسِل الوحيد.** الحدث اللي فوق (`oqueue-flush`) بيبدأ دورة الإرسال في التو،
    // فالدورة هي اللي بتقول «وصل» وهي اللي بتحكي الرفض — ومفيش محاولة سيرفر تانية من هنا.
    // قبل كده كان فيه «فحص سريع» بيبعت نفس الحركة في الخلفية بالتوازي مع الدورة: الحركة الواحدة
    // كانت بتوصل السيرفر **مرتين** (والسند كان بيتسجل مرتين)، ولو الفحص سبق الدورة ومسح السجل
    // كان الحركة بتختفي من الشاشة ومن الطابور قبل ما الدورة تعرف إنها وصلت — حركة محفوظة ومحدش
    // شايفها. العقد زي ما هو: «اتحفظت» معناها على الجهاز، والحفظ ما بيستناش الشبكة.
    return "queued";
  }
  try {
    if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");
    // A phone can say it is online while nothing goes through. The save does not wait on a request
    // that will not answer: after a few seconds it waits on the device instead, under the same id,
    // so an answer that arrives late cannot make a second row.
    const answer = await withDeadline(
      runWrite(w, clientId, false, uid ?? undefined).then(() => "done" as const),
      WRITE_WAIT_MS,
    );
    if (answer === null) throw new Error("timeout: the save did not reach the server");
    return "saved";
  } catch (e) {
    if (!isNetworkFailure(e)) throw e;
    if (!uid) throw e;
    const parked = writeAll(uid, withFreshRows(readWrites(uid), [{ ...w, qid: `W-${Date.now().toString(36)}-${clientId.slice(0, 4)}`, clientId, createdAt: Date.now(), attempts: 0, ...stampBranch() } as QueuedWrite]));
    if (!parked) throw new Error("storage full: the move is not on the device");
    return "queued";
  }
}

/** True for a queued item write: the id is the row's id, or for a new item the id it will be created with. */
function isThatProduct(w: QueuedWrite, id: string): w is Extract<QueuedWrite, { op: "product" }> {
  return w.op === "product" && (w.args.id === id || (w.args.id === null && w.clientId === id));
}

/**
 * Corrects an order that has not reached the server yet, keeping the id it was queued under, so an
 * edit made while it waits does not become an update to a row the server has never seen.
 * Returns false when nothing was queued for that order.
 */
export function replaceQueuedOrder(
  userId: string,
  id: string,
  payload: Omit<Parameters<typeof saveOrder>[0], "id">,
): boolean {
  const list = readWrites(userId);
  const at = list.findIndex((w) => {
    if (w.op !== "order") return false;
    const args = (w as Extract<QueuedWrite, { op: "order" }>).args;
    return args.id === id || w.clientId === id;
  });
  if (at < 0) return false;
  const entry = list[at] as Extract<QueuedWrite, { op: "order" }>;
  const next = [...list];
  next[at] = { ...entry, args: { ...entry.args, payload } } as QueuedWrite;
  writeAll(userId, next);
  return true;
}

/**
 * Corrects a queued item before it is sent, keeping the id it was queued under, so a second edit
 * of an item that never reached the server does not queue a change to a row that does not exist.
 * Returns false when there was nothing queued for that item.
 */
export function replaceQueuedProduct(userId: string, id: string, payload: Parameters<typeof upsertProduct>[1]): boolean {
  const q = readWrites(userId);
  let hit = false;
  const next = q.map((w) => {
    if (!isThatProduct(w, id)) return w;
    hit = true;
    const { lastError: _cleared, ...rest } = w;
    return { ...rest, args: { ...w.args, payload }, attempts: 0 };
  });
  if (hit) writeAll(userId, next);
  return hit;
}

/**
 * Throws away one queued write. For a row the server keeps refusing: it will never go through, and
 * while it waits it is counted in every balance on the device.
 */
/**
 * **ممنوع يتشال صف مستند ما اترفعش** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * الحادثة: سند صرف اتعرض «على الجهاز» وحرّك ٥ شاشات، وقعد في الطابور ٤٠ دقيقة، وبعدها اختفى
 * تمامًا بعد إعادة فتح. الحارس هنا بيمنع أي مسار — قديم أو جديد — يشيل صف **لسه ما اترفعش ولسه
 * ما اتطبّقش** — من غير سبب. الاستثناء: صف `sent === true` (اترفع فعلًا) أو صف `applied` (اتكتب في
 * مخزن الجهاز خلاص، زي السند المحلي) — دول مالهمش لازمة في الطابور. ومن ٢٧ ديسمبر ٢٠٢٦ بقى فيه
 * معامل `reason`: مسار تنضيف عارف نفسه (المستخدم مسح المستند، الصف اترحّل، جردة فشلت وأثرها ما
 * اتعملش) بيقول سببه ويشيل، والسطر بيتكتب في سجل القياسات.
 */
export function dropWrite(userId: string, qid: string, reason?: DropReason): boolean {
  const q = readWrites(userId);
  const row = q.find((w) => w.qid === qid);
  if (!row) return false;
  const settled = (row as { sent?: boolean }).sent === true || (row as { applied?: boolean }).applied === true;
  /**
   * **الحارس لسه واقف — بس مش على التنضيف المشروع** (٢٧ ديسمبر ٢٠٢٦).
   *
   * الحارس اللي اتحط ٢٦ ديسمبر منع كل شيل لصف مش مرفوع، وده كان صح للشيل الساكت. المشكلة إنه وقف
   * كمان طرق التنضيف اللي ليها سبب معروف: ترحيل الطابور بعد ما الصف اتطبّق على مخزن الجهاز،
   * الجردة اللي فشلت بـ«الصنف مش موجود»، دور اتغيّر وصاحبه أكّد الشيل، ومستخدم داس «امسح» على
   * مستند هو نفسه شايفه. النتيجة: طابور ما بيفضاش، وعدّاد ما بيوصلش صفر، ومستند بيتمسح من شاشة
   * وبيرجع تاني بعد ما الدورة تبعت صفه.
   *
   * الفرق بقى **معلن مش مخمّن**: اللي عنده سبب (`reason`) بيشيل، واللي معندوش بياخد الحارس القديم
   * زي ما هو. وكل شيل بسبب بيتكتب في نفس سجل القياسات بالسطر اللي يقول السبب.
   */
  if (!settled && !reason) {
    /**
     * السطر في `launch-log` (نفس سجل القياسات اللي المراجع بيقراه من الجهاز) — عشان لو حصل تاني
     * نعرف مين حاول يشيله، مش نخمّن.
     */
    try {
      noteScreenCost("queue", `رفض شيل صف مش مرفوع · ${String((row as { op?: string }).op ?? "?")} · ${qid}`);
    } catch {
      /* السجل ما يمنعش الحارس */
    }
    return false;
  }
  if (reason) {
    try {
      noteScreenCost("queue", `شيل بسبب ${reason} · ${String((row as { op?: string }).op ?? "?")} · ${qid}`);
    } catch {
      /* السجل ما يمنعش التنضيف */
    }
  }
  const next = q.filter((w) => w.qid !== qid);
  if (next.length === q.length) return false;
  writeAll(userId, next);
  return true;
}

/**
 * **سبب شيل صف من الطابور** (٢٧ ديسمبر ٢٠٢٦): الشيل المسموح لازم يقول ليه.
 *
 * - `user-delete`: المستخدم مسح المستند بنفسه (زر «امسح» أو حذف طلبية لسه ما اترفعتش).
 * - `applied-to-device`: الصف اتطبّق على مخزن الجهاز (ترحيل الطابور أو جردة اتطبقت).
 * - `migrated`: الصف اتحوّل لصف في قاعدة الجهاز.
 * - `purged`: تنضيف صف فشل فعلًا وأثره ما اتعملش.
 * - `role-scope`: الدور اتغيّر، وصاحب الجهاز شاف اللي هيتشال وأكد.
 */
export type DropReason = "user-delete" | "applied-to-device" | "migrated" | "purged" | "role-scope";

/**
 * **الجردة اللي اتطبّقت على الجهاز بتتعلّم `applied` مرة واحدة** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الاعتماد بيكتب صف الجردة وصف الحركة في الطابور، وبعدها بيكتب الكمية على مخزن الجهاز
 * (`applyCountedQuantities`). الصفّين دول بقوا **متطبّقين**: الشاشات بتحسبهم خلاص، فلو الشركة بقيت
 * فيها مندوب تاني (`clearLocalFlags`) ما ينفعش يتبعتوا — حركة مخزون مكرّرة ورصيد مضاعف. وكمان
 * الشيل بقى مسموح من غير ما يعدّي على حارس الصف المش مرفوع.
 *
 * الدالة idempotent: النداء التاني على نفس المعرّفات بيرجّع صفر.
 */
export function settleAppliedWrites(userId: string, clientIds: string[]): number {
  const ids = new Set(clientIds.filter((id): id is string => !!id));
  if (!userId || ids.size === 0) return 0;
  const list = readWrites(userId);
  let changed = 0;
  const next = list.map((w) => {
    if (!ids.has(w.clientId) || (w as { applied?: boolean }).applied) return w;
    changed += 1;
    return { ...w, applied: true } as QueuedWrite;
  });
  if (changed === 0) return 0;
  if (!writeAll(userId, next)) return 0;
  return changed;
}

/**
 * **مستند اتحذف وهو لسه في الطابور** (٢٧ ديسمبر ٢٠٢٦): صف الإنشاء بتاعه يتشال في نفس اللحظة.
 *
 * سند لسه ما اترفعش، واتمسح من شاشته: لو صف الإنشاء فضل، الدورة بتبعته بعدين والسند **يرجع** —
 * والرصيد اللي كان اتصلّح يرجع غلط. الحذف بيمشي على نفس المستند بمعرّفه، فالإنشاء اللي لسه ما
 * اترفعش بيتشال (مع سبب `user-delete`)، والحذف هو اللي يتسجل.
 */
const CREATE_OF_DELETE: Partial<Record<WriteOp["op"], WriteOp["op"]>> = {
  payment_delete: "payment",
  expense_delete: "expense",
  quotation_delete: "quotation",
  order_delete: "order",
  product_delete: "product",
  party_delete: "party",
};

/** يشيل من الطابور صف الإنشاء اللي الحذف ده بيلغيه. بترجّع قائمة جديدة وعدد اللي اتشال. */
export function withoutSupersededCreate(list: QueuedWrite[], w: WriteOp): { list: QueuedWrite[]; dropped: number } {
  const createOp = CREATE_OF_DELETE[w.op];
  if (!createOp) return { list, dropped: 0 };
  const id = String((w.args as { id?: string }).id ?? "");
  if (!id) return { list, dropped: 0 };
  const keep: QueuedWrite[] = [];
  let dropped = 0;
  for (const row of list) {
    const sameId = row.clientId === id || String((row.args as { id?: string }).id ?? "") === id;
    if (row.op === createOp && sameId) {
      dropped += 1;
      continue;
    }
    keep.push(row);
  }
  return { list: keep, dropped };
}

/** الطابور بعد ما الصفوف الجديدة تدخل، مع شيل أي إنشاء بيلغيه حذف جديد. */
function withFreshRows(list: QueuedWrite[], fresh: QueuedWrite[]): QueuedWrite[] {
  let base = list;
  for (const row of fresh) base = withoutSupersededCreate(base, row).list;
  return [...base, ...fresh];
}

/**
 * «جرّب تاني» على حركة مرفوضة أو واقفة: بترجّعها للطابور من أول وجديد.
 *
 * من غيرها الحركة المرفوضة رفضًا دائمًا كانت تقعد للأبد: `refused` بيمنع إعادة المحاولة التلقائية
 * (وهو المطلوب)، فلازم يبقى فيه طريق يدوي — وإلا بقى العيب «مستنية للأبد» بدل «اتشالت».
 */
export function retryWrite(userId: string, qid: string): boolean {
  const q = readWrites(userId);
  let hit = false;
  const next = q.map((w) => {
    if (w.qid !== qid) return w;
    hit = true;
    const rest = { ...w };
    delete (rest as { refused?: string }).refused;
    return { ...rest, attempts: 0, nextAttemptAt: 0, stuck: false } as QueuedWrite;
  });
  if (hit) writeAll(userId, next);
  return hit;
}

/** Drops a queued item that was never sent (deleted before it went). Returns false when none was queued. */
export function dropQueuedProduct(userId: string, id: string): boolean {
  const q = readWrites(userId);
  const next = q.filter((w) => !isThatProduct(w, id));
  if (next.length === q.length) return false;
  writeAll(userId, next);
  return true;
}

/** How long a save waits for the server before it waits on the device instead. */
export const WRITE_WAIT_MS = 8000;

export interface WriteFlushResult { sent: number; failed: number; remaining: number }

/** Oldest first. Stops at the first network failure; a refused write stays with its error. */
/** How long one queued write may take before the pass gives up on it and leaves it for the next one.
 *  Generous, because a real invoice on a weak link is slow; short enough that a hung socket cannot
 *  hold the queue for the rest of the day. */
export const FLUSH_ENTRY_WAIT_MS = 60_000;

/** The pass that is running now, if any. Two passes at once is how a delete and a save of the same
 *  invoice reach the server in the wrong order, so a second caller waits for the running one. */
let writePass: Promise<WriteFlushResult> | null = null;

export function flushWrites(userId: string, isOnline: () => boolean = () => (typeof navigator === "undefined" ? true : navigator.onLine)): Promise<WriteFlushResult> {
  if (writePass) return writePass;
  // No connection: the pass is not started at all, so nothing waits on a request that cannot land
  // (P56). Everything stays where it is and the next cycle sends it. `false` only — an answer that
  // is not there at all (a shell with no `navigator.onLine`) is not a phone that is offline.
  if (isOnline() === false) return Promise.resolve({ sent: 0, failed: 0, remaining: readWrites(userId).length });
  const pass = (async () => {
    quietWrites++;
    try {
      return await runWritePass(userId, isOnline);
    } finally {
      quietWrites = Math.max(quietWrites - 1, 0);
      // Once, at the end of the pass: the screens read the queue one time and still see its last state.
      if (quietWrites === 0 && quietPending) {
        quietPending = false;
        announceQueueChange();
      }
    }
  })().finally(() => {
    if (writePass === pass) writePass = null;
  });
  writePass = pass;
  return pass;
}

/** How long one receipt photo may take before it waits for the next pass. */
export const RECEIPT_WAIT_MS = 120_000;

/**
 * The photos first, on their own, before any document is sent.
 *
 * A receipt photo was uploaded **inside** the queue pass: on a weak link the upload alone outlasted
 * the 60-second document deadline, the pass read that as a dead connection and stopped, and the six
 * documents behind it were never tried — a queue that never empties while the phone is online
 * (Mena, 16 December 2026). The upload has its own deadline and its own failure: it writes the path
 * onto the queued document and the document goes out as usual, with or without the photo.
 */
async function uploadQueuedReceipts(userId: string, isOnline: () => boolean): Promise<void> {
  for (const entry of readWrites(userId)) {
    if (!isOnline()) return;
    const key = "receiptKey" in entry ? entry.receiptKey : undefined;
    if (!key) continue;
    const already = "receipt_path" in entry.args ? (entry.args as { receipt_path?: string | null }).receipt_path : undefined;
    const patched = "patch" in entry.args ? (entry.args.patch as { receipt_path?: string | null }).receipt_path : undefined;
    if (already || patched) continue;
    try {
      const file = await getPendingReceipt(key);
      if (!file) continue;
      const path = await withDeadline(cancelWhenOffline(uploadReceipt(userId, file), isOnline), RECEIPT_WAIT_MS);
      if (path === null) continue;
      writeAll(
        userId,
        readWrites(userId).map((x) => {
          if (x.qid !== entry.qid) return x;
          if ("receipt_path" in x.args) return { ...x, args: { ...x.args, receipt_path: path } } as QueuedWrite;
          if ("patch" in x.args) return { ...x, args: { ...x.args, patch: { ...x.args.patch, receipt_path: path } } } as QueuedWrite;
          return x;
        }),
      );
      await dropPendingReceipt(key).catch(() => undefined);
    } catch {
      // الصورة تستنى الدورة الجاية. المصروف نفسه ما يتعلّقش بصورة — **لكن المستخدم لازم يعرف**.
      // قبل كده الصورة كانت تروح والمصروف يتنفّذ من غيرها في صمت، فالورقة اللي في إيده تبقى
      // من غير الإيصال وهو فاكر إنه ارفق. إشعار بيفضل في قايمة الإشعارات (مش توست بيعدّي).
      await pushNotification(
        "receipt_failed",
        "صورة إيصال مصروف ما اترفعتش — المصروف اتحفظ من غير الصورة. ارفعها من شاشة المصروفات.",
      ).catch(() => undefined);
    }
  }
}

async function runWritePass(userId: string, isOnline: () => boolean): Promise<WriteFlushResult> {
  const start = readWrites(userId);
  let sent = 0;
  let failed = 0;
  // Every change lands on the queue as it is on the device at that moment, never on the list this
  // pass started with. A count typed while the one before it is still in the air is a new entry: a
  // pass that wrote its own stale list back would take that entry with it, and the number he just
  // typed would go back to what it was with nothing on the screen to say so.
  const change = (edit: (list: QueuedWrite[]) => QueuedWrite[]) => writeAll(userId, edit(readWrites(userId)));
  // الصور الأول، بره الدورة: صورة واحدة تقيلة ما تمنعش أي مستند تاني إنه يتبعت.
  await uploadQueuedReceipts(userId, isOnline);
  for (const entry of [...start].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!isOnline()) break;
    // مرفوضة رفضًا دائمًا: ما بتتعادش لوحدها. بتستنى «جرّب تاني» من صاحبها.
    if (entry.refused) continue;
    // **محلي بالكامل**: الحركة محفوظة على الجهاز ومش هتتبعت — مفيش إرسال ولا رفض.
    if (entry.local) continue;
    // لسه في وقته؟ الرفض بيزوّد المهلة، والمستند بيتبعت أول ما وقته ييجي — وما بيتشالش أبدًا.
    if ((Number(entry.nextAttemptAt) || 0) > Date.now()) continue;
    // Between two documents the thread goes back to the screen: a pass over twenty queued writes
    // must not be one long task he can feel (P56).
    await yieldToUi();
    try {
      const landed = await withDeadline(
        withServerBranch(
          entry.branchId,
          () => cancelWhenOffline(runWrite(entry, entry.clientId, true, userId), isOnline),
          undefined,
          entry.companyId,
        ),
        FLUSH_ENTRY_WAIT_MS,
      );
      if (landed === null) throw new DocumentDeadlineError("المستند عدّى مهلته في الطابور — هيتبعت في الدورة الجاية");
      // A voucher that has just landed goes to the screens and to the copy on the device before the
      // entry that carried it is cleared: the phone may lose the signal in that moment, and the
      // account statement then has to work out the balance with the receipt already in it.
      /**
       * **إقرار المزامنة**: المستند ده بقى على السيرفر بمعرّف تاني. بنسجّل الربط، فالحساب يعرف إن
       * نسخة الجهاز ونسخة السيرفر مستند واحد (كان بيتحسب مرتين: ٣٥٧٠ بدل ٣٦٢٠).
       */
      if (landed && typeof landed === "object" && "id" in landed) {
        noteSyncId(userId, entry.clientId, String((landed as { id?: unknown }).id ?? ""));
      }
      if (entry.op === "payment" && landed && typeof landed === "object" && "id" in landed && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("oqueue-payment-landed", { detail: landed }));
      }
      // **صف طرف أو صنف وصل**: الشاشة بتحدّث الكاش بالصف اللي رجع على طول. من غيره الرصيد
      // الافتتاحي كان بيتحفظ والرقم على الشاشة يفضل زي ما هو لحد إعادة القراءة — «اتحفظ» ورقم
      // ما اتحركش (٢٠ ديسمبر ٢٠٢٦).
      if ((entry.op === "party" || entry.op === "product") && landed && typeof landed === "object" && "id" in landed && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("oqueue-row-landed", { detail: { op: entry.op, row: landed } }));
      }
      change((list) => list.filter((x) => x.qid !== entry.qid));
      sent++;
    } catch (e) {
      // The link went down in the middle of this document (P56): it was never tried, so it is not a
      // refusal and not an attempt. It keeps its place and its wait, and the next cycle sends it.
      if (isOfflineNow(e)) break;
      if (alreadyThere(e) || isPartyNameConflict(e, entry)) {
        // «مرفوض لأنه متسجل قبل كده» مش دليل إنه متسجل: لازم نتأكد إن الصف موجود فعلًا قبل ما
        // نشيل السجل من الطابور. من غير التأكد ده، سند كان بيتمسح من البرنامج بسبب تصادم مفتاح
        // وهو مش موجود على السيرفر.
        const exists = await rowExists(entry).catch(() => true);
        if (exists) {
          change((list) => list.filter((x) => x.qid !== entry.qid));
          sent++;
          continue;
        }
        // الاسم مكرر فعلًا وسجل مختلف: رسالة عربي مفهومة بدل نص قاعدة البيانات.
        if (isPartyNameConflict(e, entry)) {
          throw new Error("الاسم موجود بالفعل — افتح السجل الموجود وعدّله، أو اختار اسم تاني");
        }
      }
      // فشل الشبكة (أو جلسة محتاجة تسجيل دخول) **مش** رفض للسند: ما بيعدّش محاولة فاشلة، وما
      // بيعلمش السند «محتاج تدخل منك». قبل كده أي خطأ مش أوفلاين كان بيزوّد العدّاد، فسند على نت
      // ضعيف كان بيوصل ٥ محاولات ويطلع إنذار أحمر «السبب مش معروف» ومفيش حاجة غلط.
      // طابور الفواتير بيعمل كده بالظبط (offline-queue) — القاعدة بقت واحدة.
      if (isNetworkFailure(e) || isSessionProblem(e)) {
        if (entry.op === "payment") markPaymentSyncFailed(userId, entry.clientId, String((e as Error)?.message ?? e));
        if (isNetworkFailure(e)) break;
        continue;
      }
      failed++;
      // المزامنة فشلت: السند بيفضل على الجهاز، وبيتعلم «مش مترفع» بسببه.
      if (entry.op === "payment") markPaymentSyncFailed(userId, entry.clientId, String((e as Error)?.message ?? e));
      const attempts = entry.attempts + 1;
      /**
       * **رفض دائم** (٢٠ ديسمبر ٢٠٢٦): الحركة بتفضل في الطابور بالسبب، وبتتعلّم `refused` فما
       * بتتعادش لوحدها. إعادة المحاولة كل دقيقة على رفض مش هيتغيّر = دوامة تجميد، وأسوأ من إن
       * الحركة تستنى حد يبص عليها. «جرّب تاني» في شاشة المستندات المعلّقة هي الطريق الوحيد للخروج.
       */
      if (isPermanentRefusal(e)) {
        const reason = String((e as Error)?.message ?? e).trim().slice(0, 200) || "رفضه السيرفر";
        change((list) =>
          list.map((x) =>
            x.qid === entry.qid ? { ...x, attempts, lastError: reason, stuck: true, refused: reason, nextAttemptAt: 0 } : x,
          ),
        );
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("owrite-refused", { detail: { message: reason } }));
        }
        continue;
      }
      const refusal = String((e as Error)?.message ?? e).trim();
      change((list) =>
        list.map((x) =>
          x.qid === entry.qid
            ? {
                ...x,
                attempts,
                lastError: String((e as Error)?.message ?? e).slice(0, 200),
                nextAttemptAt: Date.now() + writeRetryDelayMs(attempts),
                stuck: attempts >= WRITE_MAX_ATTEMPTS,
              }
            : x,
        ),
      );
      // **الرفض بيتقال على الشاشة في نفس اللحظة** (قرار مينا، ١٨ ديسمبر ٢٠٢٦): الدورة هي المُرسِل
      // الوحيد، فهي اللي بتحكي السبب. السند بيفضل في الطابور بـ`lastError` — ما يختفيش من البرنامج.
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("owrite-refused", { detail: { message: refusal || "رفضه السيرفر" } }));
      }
      // مهلة المستند نفسه مش شبكة فاصلة: اللي بعده بيتجرب في نفس الدورة.
      if (isDocumentDeadline(e)) continue;
      if (isNetworkFailure(e)) break;
    }
  }
  return { sent, failed, remaining: readWrites(userId).length };
}
