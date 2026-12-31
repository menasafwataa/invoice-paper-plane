import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useDeviceInvoiceLines, useReadAll } from "./read-all";
import { useCountTimes } from "./stock-count-times";
import { useRecordedProducts } from "./stock-recorded";
import { applySavedStockAfterCounts } from "./stock-onhand";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { categoriesQuery, chequeDay, docCountsQuery, localDbBalancesQuery, expensesQuery, partiesQuery, invoicesQuery, ordersQuery, partyBalancesQuery, paymentsQuery, priceListPricesQuery, priceListsQuery, productsQuery, quotationsQuery, stockMovementsQuery, stockQuery, transfersQuery, visitsQuery, warehousesQuery } from "./data";
import type { DocCounts, ProductCategory } from "./data";
import { readQueue, removeQueued, type QueuedInvoice } from "./offline-queue";
import { dropWrite, readWrites, writeQueuedRows, type QueuedWrite } from "./write-queue";
import { currentUserId } from "./session";
import { storedUserId } from "./auth-session";
import { numberTail } from "./invoice-order";
import { cairoDay } from "./cairo-time";
import { readOfflineEntry } from "./offline-cache";
import { readPaymentSync, voucherRowsNotInList } from "./local-payments";
import { readDeviceQueue } from "./stock-onhand";
import { ledgerLogRows, readMovements } from "./stock-ledger-store";
import { APPLY_STOCK_ON_SAVE } from "./local-products";
import { beforeCutover, stockCutoverAt } from "./stock-cutover";
import { isLocalOnly, mayPush } from "./local-only";
import {
  invoiceStockMovements,
  productDeltas,
  pendingCountQuantities,
  queuedCountMovements,
  queuedDeleteMovements,
  queuedTransferMovements,
  transferStockMovements,
  warehouseDeltas,
  warehouseStockKey,
  type StockMovement,
} from "./local-ledger";
import { invoiceEffect, lineTotalOf, paidOnInvoice, pendingMovementRows, returnAccountEffect, voucherEffect, type Movement, type PartyBalances, type PartyBalancesRows } from "./accounting";
import {
  balanceDisagreements,
  devicePartyBalances,
  missingDocumentCount,
  normalizePartyBalancesRows,
  type BalanceDisagreement,
} from "./party-balances";
import type { Cheque, Expense, Invoice, InvoiceItem, InvoiceType, Order, Party, PartyKind, Payment, PaymentDirection, PriceList, PriceListPrice, Product, Promotion, ProductStock, Quotation, StockLog, StockTransfer, Visit, Warehouse } from "./types";
import { openingForPaper } from "./paper-account";
import { readPendingOpenings } from "./pending-opening";
import { applyOrderDone } from "./order-done";
// **كان مستخدم من غير استيراد** (٢٧ ديسمبر ٢٠٢٦): `useNotLoaded("invoices")` في `usePendingStockCounts`
// من غير `import`، فـ`tsc` قال `Cannot find name` والبناء مرّره — والملف المنشور طلع فيه نداء لدالة
// مش موجودة (`ReferenceError: useNotLoaded is not defined`) عند أول فتح، فالشاشة بقت «تعذر تحميل
// الصفحة». السطر ده هو الإصلاح.
import { useNotLoaded } from "./offline-status";
import { noteMirrorEvent } from "./mirror-log";
import { canonicalPartyMap } from "./balance-keys";

/** An invoice saved on the device that has not reached the server yet (no real number). */
export type PendingInvoice = Invoice & {
  pending: true;
  localId: string;
  lastError?: string | undefined;
  /** What the server said, in its own words, for the line under the reason. */
  lastErrorRaw?: string | undefined;
  /** It stopped retrying and is waiting for him. */
  stuck?: boolean | undefined;
  /**
   * **محفوظ على الجهاز، مش «بانتظار الإرسال»** (٢٠ ديسمبر ٢٠٢٦، مينا: «مش عايزين حاجه تترسل اصلا»).
   * في الشركة ذات المستخدم الواحد مفيش طابور إرسال: المستند بيتحفظ ويبقى محفوظ، والشاشة ما تقولش
   * «هيتبعت» ولا «مش بيتبعت».
   */
  local?: boolean | undefined;
};

/**
 * The rows every money screen works on: what the server saved plus what the queue still holds.
 *
 * Reports and profits both go through this one function, so the two screens can never be about two
 * different sets of invoices. Mena, 9 December: the queue counts in both, and they must show the same
 * rows - he works in the street with no connection, and a report that leaves out his own day reads
 * as a broken program.
 */
export function rowsWithQueue<T>(saved: T[], queued: T[]): T[] {
  return queued.length ? [...queued, ...saved] : saved;
}

/** صفوف الطابور اللي اتسجل إنها بلا بنود في الجلسة دي (مرة واحدة لكل صف). */
const loggedEmptyRows = new Set<string>();

export function pendingAsInvoices(queue: QueuedInvoice[]): PendingInvoice[] {
  // An edit is not a new invoice: it changes one that is already on the server.
  /**
   * **الصف اللي في المخزن ما يتشالش من القايمة عشان علامة إرسال** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع:
   * فاتورة مخزّنة `pending` ومش ظاهرة في `/invoices` ولا محسوبة في بيع اليوم).
   *
   * الفلتر كان بيشيل أي صف `invoiceSent`، وفي الوضع المحلي مفيش إرسال أصلًا — فصف اتعلّم من محاولة
   * قديمة يختفي من الشاشة ويفضل في المخزن. الفاتورة المحلية (`local`) بتفضل في القايمة دايمًا؛
   * والصف اللي اتقال إنه اتبعت ومش محلي بيتشال زي الأول.
   */
  /**
   * **صف في الطابور بلا بنود بيتسجل بالاسم** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد): ده الرقم التاني —
   * عدد البنود وقت ما الصف بيتطبّق على الجهاز. لو `enqueue` قال ٢ وده قال ٠، البنود ضاعت **بعد**
   * الحفظ؛ ولو الاتنين ٠، ضاعت قبله.
   */
  for (const q of queue) {
    if (q.kind !== "update" && (!Array.isArray(q.items) || q.items.length === 0) && !loggedEmptyRows.has(q.localId)) {
      // مرة واحدة لكل صف في الجلسة: الدالة دي بتتنادى مع كل رندر، والسجل ٦٠ حدث بس.
      loggedEmptyRows.add(q.localId);
      noteMirrorEvent({ name: `pending:${q.localId}`, reason: "items", after: 0, detail: `total=${Number(q.invoice?.total) || 0}` });
    }
  }
  return queue.filter((q) => q.kind !== "update" && !(q.invoiceSent && !q.local)).map((q) => ({
    /**
     * **كل حقول الفاتورة تعدّي، مش قايمة مختارة** (٢٥ ديسمبر ٢٠٢٦).
     *
     * الصف كان بيتبني حقل حقل، فأي حقل مش مذكور بالاسم بيتوه. `payment_recorded` كان أول واحد
     * دفع التمن: الفاتورة بتتكتب في الطابور بيه، والصف اللي الشاشات بتقرا منه بيطلع من غيره،
     * فـ`paidOnInvoice` ترجع للقاعدة القديمة (نقدي = مدفوع بالكامل) — الشاشة تقول «مدفوع ٠»
     * والكشف يقول «مدفوع مع الفاتورة = ١٠٠٠» على نفس الفاتورة.
     *
     * الـspread بيخلي أي حقل جديد يتضاف على الفاتورة يعدّي لوحده، من غير ما حد يفتكر يضيفه هنا.
     * اللي تحت الـspread هو الحقول اللي **بتتحسب** على الجهاز، مش بتتنقل زي ما هي.
     */
    ...(q.invoice as unknown as Partial<PendingInvoice>),
    id: q.localId,
    localId: q.localId,
    pending: true as const,
    // فرع الطابور بيكسب لو موجود؛ لو مش موجود، فرع الفاتورة نفسها يفضل (كان بيتمسح لـnull
    // والـspread فوق بيجيبه — الترتيب هنا هو اللي بيحدد).
    branch_id: q.branchId ?? (q.invoice as unknown as { branch_id?: string | null }).branch_id ?? null,
    lastError: q.lastError,
    lastErrorRaw: q.lastErrorRaw,
    stuck: q.stuck,
    local: q.local,
    // الرقم ممكن يكون على صف الطابور نفسه مش جوه الحمولة (٣٣١): القايمة كانت بتقول «من غير رقم».
    number: q.invoice.number ?? q.number ?? null,
    invoice_type: q.invoice.invoice_type,
    party_id: q.invoice.party_id,
    party_name: q.invoice.party_name,
    party_phone: null,
    subtotal: q.invoice.subtotal,
    discount: q.invoice.discount,
    extra_charges: q.invoice.extra_charges ?? [],
    extra_total: (q.invoice.extra_charges ?? []).reduce((s, e) => s + (Number(e.amount) || 0), 0),
    total: q.invoice.total,
    // **سند الزيادة ما بيتحسبش في `paid_amount`.** ده سند من بناء قديم (قبل ١١ ديسمبر)، والسيرفر
    // بيكتبه **سند منفصل** — فإضافته هنا كانت بتخلي الفاتورة المعلّقة تطبع «مدفوع ١٣٠٠» على إجمالي
    // ١٠٠٠، والورق يختلف عن اللي السيرفر هيحفظه (عيب ١١ من مراجعة الحساب المكرر). أثر الرصيد جاي
    // من السند نفسه (شوف `pendingExtraPayments`)، والمدفوع على الفاتورة هو مدفوعها.
    // نفس قاعدة `invoiceFromQueued`: المدفوع اللي في الطابور هو المدفوع، مش الإجمالي (٢٨٦).
    /**
     * **المدفوع السالب ما يتقصّش لصفر** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة): `Math.max(...||0, 0)` كان
     * بيرجّع ٠ لأي فاتورة مدفوعة بقيمة سالبة، فيبقى نفس المستند برقمين — «مدفوع ٠» وهو في الطابور،
     * والقيمة الحقيقية بعد ما يتنفّذ. تلات فواتير على جهاز مينا سالبة فعلًا (ق-09891 −180 ·
     * ق-07674 −4,352 · ق-03789 −3,455)، فالحالة مش نظرية.
     */
    paid_amount: Number.isFinite(Number(q.invoice.paid_amount)) ? Number(q.invoice.paid_amount) : 0,
    // **العلامة لازم تعدّي مع الصف**: من غيرها `paidOnInvoice` بتشوفها فاضية على صف الطابور
    // وترجع للقاعدة القديمة (نقدي = مدفوع بالكامل)، فكشف الحساب يقول «مدفوع ١٠٠٠» على فاتورة
    // مدفوعة صفر — والشاشة (اللي بتقرا `paid_amount` خام) تقول «مدفوع ٠».
    payment_recorded: q.invoice.payment_recorded ?? null,
    notes: q.invoice.notes,
    stock_applied: false,
    ref_invoice_id: q.invoice.ref_invoice_id ?? null,
    // المرتجع الكاش: المبلغ اللي رجع للطرف، بيتضاف للرصيد من الطابور لحد ما السند يوصله.
    refund_kind: q.invoice.refund_kind ?? null,
    refund_cash: q.invoice.refund_cash ?? null,
    warehouse_id: q.invoice.warehouse_id ?? null,
    // The invoice's own day, which is the day it was written unless he dated it back. The queue's
    // timestamp is only when it was made, and using it put an offline invoice on today's list and
    // then moved it to another day the moment it synced.
    created_at: q.invoice.created_at ?? new Date(q.createdAt).toISOString(),
    invoice_items: q.items.map((it) => ({ ...it, total: lineTotalOf(it) })),
  }));
}

export { invoiceEffect } from "./accounting";

/**
 * The invoice as the server had it, before a queued edit.
 *
 * The invoice list answers when the device holds the row. When it does not — offline, or an old
 * invoice the list never downloaded — the numbers the queue kept at the moment of the edit answer
 * instead, so the balance still moves by the right amount.
 */
export function beforeEditOf(q: QueuedInvoice, invoiceById: Map<string, Invoice>): Invoice | undefined {
  if (!q.invoiceId) return undefined;
  const known = invoiceById.get(q.invoiceId);
  if (known) return known;
  if (!q.before) return undefined;
  return { ...(q.before as unknown as Invoice), id: q.invoiceId };
}

/** The row a server invoice becomes once a queued edit is applied to it. */
export function asEditedInvoice(inv: Invoice, q: QueuedInvoice): PendingInvoice {
  const edited = q.invoice;
  const total = Number(edited.total) || 0;
  const extras = edited.extra_charges ?? [];
  return {
    ...inv,
    invoice_type: edited.invoice_type,
    party_id: edited.party_id ?? null,
    party_name: edited.party_name ?? null,
    party_phone: inv.party_phone ?? null,
    subtotal: Number(edited.subtotal) || 0,
    discount: Number(edited.discount) || 0,
    extra_charges: extras,
    extra_total: extras.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    total,
    // المدفوع بييجي من التعديل زي ما هو: `invoice-edit-save.ts` هو اللي بيقرر المدفوع الصح (نقدي
    // بيتبع الإجمالي، والزيادة اللي اتدفعت فوق الفاتورة بتفضل). قبل كده الشاشة كانت بتفرض
    // `paid = total` لأي فاتورة نقدي، ففاتورة ١٠٠٠ اتدفع فيها ١٢٠٠ واتعدّلت لـ١١٠٠ كانت الزيادة
    // بتختفي من رصيد العميل على الجهاز والورق بيقول رقم غير اللي السيرفر هيحفظه.
    // الرجوع لـ`total` بس لما التعديل ما جابش مدفوع خالص.
    // نفس قاعدة `pendingAsInvoices`: الدفعة الزيادة سند لوحدها، مش جزء من مدفوع الفاتورة.
    paid_amount:
      edited.paid_amount === undefined || edited.paid_amount === null
        ? edited.invoice_type === "cash_sale"
          ? total
          : 0
        : Number(edited.paid_amount) || 0,
    notes: edited.notes ?? null,
    ref_invoice_id: edited.ref_invoice_id ?? inv.ref_invoice_id ?? null,
    warehouse_id: edited.warehouse_id ?? inv.warehouse_id ?? null,
    created_at: edited.created_at ?? inv.created_at,
    invoice_items: q.items,
    pending: true as const,
    localId: q.localId,
    lastError: q.lastError,
  };
}

/**
 * Every invoice the phone knows about: the ones still waiting to be sent, then the server's with the
 * queued edits applied and the queued deletes taken out. A queued edit shows its new figures at once
 * instead of waiting for the sync: the app has to move with no signal.
 */
/**
 * مفاتيح «الفاتورة دي موجودة على السيرفر» — مرة واحدة لكل قايمة، مش مع كل حدث في الطابور.
 *
 * كل حدث `oqueue-change` (واحد كل دورة مزامنة) كان بيعيد بناء مجموعتين من كل فاتورة على الجهاز:
 * `id:…` و`n:…` — على ٣٨ ألف فاتورة يعني ٧٦ ألف نص جديد على الخيط الرئيسي في كل حدث، والجهاز
 * بيجمّعهم بعدها (GC). القايمة نفسها مرجعها ثابت من react-query، فالذاكرة هنا بتخلي التكلفة على قد
 * الطابور (٢٠ مستند) مش على قد التاريخ كله. (٢٠ ديسمبر ٢٠٢٦)
 */
const landedCache = new WeakMap<Invoice[], Set<string>>();
function landedKeysOf(server: Invoice[]): Set<string> {
  const hit = landedCache.get(server);
  if (hit) return hit;
  const landed = new Set<string>();
  for (const r of server ?? []) {
    if (!r) continue;
    if (r.id) landed.add(`id:${r.id}`);
    const tail = numberTail(r.number);
    if (tail !== null) landed.add(`n:${tail}`);
  }
  landedCache.set(server, landed);
  return landed;
}

export function applyQueuedInvoiceWrites(server: Invoice[], queue: QueuedInvoice[], writes: QueuedWrite[]): Invoice[] {
  const deleted = new Set(
    writes.filter((w) => w.op === "invoice_delete").map((w) => (w as Extract<QueuedWrite, { op: "invoice_delete" }>).args.id),
  );
  const updates = new Map<string, QueuedInvoice>();
  for (const q of queue) if (q.kind === "update" && q.invoiceId) updates.set(q.invoiceId, q);
  // طابور فاضي = نفس القايمة بالحرف. الرجوع بنفس المرجع بيمنع إعادة حساب كل حاجة مبنية على القايمة
  // (الأرصدة، الطرفين، شاشة الفاتورة) مع كل حدث طابور، ومعاه تخصيص مصفوفة جديدة من ٣٨ ألف صف.
  if (!queue.length && !deleted.size) return server;
  const rows =
    deleted.size || updates.size
      ? server
          .filter((i) => !deleted.has(i.id))
          .map((i) => {
            const q = updates.get(i.id);
            return q ? asEditedInvoice(i, q) : i;
          })
      : server;
  // **الفاتورة اللي وصلت السيرفر وردّها ضاع ما تتحسبش مرتين**: الطابور بيفضل شايلها (الرد ما وصلش،
  // فمفيش حاجة تقول إنها نزلت)، والسيرفر بقى فيه صفها — فالقايمة كانت بتعرضها مرتين والرصيد
  // بيخصمها مرتين (مني، ١٨ ديسمبر 2026). رقم الفاتورة هو المفتاح اللي الجهاز والسيرفر بيتفقوا
  // عليه: الجهاز بياخده من البلوك المحجوز قبل الطباعة، والسيرفر بيحفظه زي ما هو.
  const landed = landedKeysOf(server);
  const fresh = pendingAsInvoices(queue).filter((p) => {
    if (landed.has(`id:${p.id}`)) return false;
    const tail = numberTail(p.number);
    return tail === null || !landed.has(`n:${tail}`);
  });
  if (!fresh.length) return rows;
  return [...fresh, ...rows];
}

/** Vouchers with the queued edits applied and the queued deletes taken out. */
export function applyQueuedPaymentWrites(server: Payment[], writes: QueuedWrite[]): Payment[] {
  const patches = new Map<string, Partial<Payment> & { at?: number }>();
  const deleted = new Set<string>();
  for (const w of writes) {
    // A half-written entry is not a voucher: it is skipped here instead of becoming a row the
    // statement then has to draw with no party, no amount and no id.
    if (!w || !w.args) continue;
    /**
     * **التعديل الأقدم من الصف ما بيكسبش** (٢٨ ديسمبر ٢٠٢٦، بوابة `c49a227e`: كشف عليان ١٢٣٬٣٧٨٫٠٠
     * والسند في القاعدة ٢٬٩٣٧٫٢٧، وتعديل في الطابور بـ٤٬٠٢١٫٦٣ — الفرق ١٬٠٨٤٫٣٦).
     *
     * الكشف والورق بيبنوا السندات من هنا (`applyQueuedPaymentWrites`)، مش من `read-all` — فإصلاح
     * `read-all` وحده ما وصّلش لهم. القاعدة واحدة في كل المسارات: التعديل بيتطبّق لو هو أحدث من
     * الصف المخزّن؛ لو الصف اتكتب بعده (استعادة، مزامنة، تعديل تاني) فالتعديل بقى تاريخ.
     */
    if (w.op === "payment_update" && w.args.id) {
      const at = Number(w.createdAt) || 0;
      const seen = patches.get(w.args.id);
      /**
       * **محتوى التعديل بيتخزّن مفكوك، مش مغلّف** (٣١ ديسمبر ٢٠٢٦، عيب مقاس): كان بيتخزّن
       * `{ patch: {...}, at }`، و`withPatch` بتفكّ `at` وتفرد الباقي على الصف — فالصف كان بياخد مفتاح
       * اسمه `patch` والمبلغ **ما بيتغيّرش**: تعديل سند من ١٠٠ لـ٣٠ كان بيفضل ١٠٠ على الشاشة والكشف
       * والورق لحد ما السيرفر يرد. القاعدة زي ما هي (الأحدث يكسب)، والمحتوى بقى هو اللي بيتفرد.
       */
      if (!seen || at >= (Number(seen.at) || 0)) patches.set(w.args.id, { ...(w.args.patch as Partial<Payment>), at } as never);
    }
    else if (w.op === "payment_delete" && w.args.id) deleted.add(w.args.id);
  }
  // شيك اتحصّل أوفلاين واترجّع/اتمسح أوفلاين: التحصيل بيتشال معاه.
  // `returnCheque`/`deleteCheque` بيمسحوا الدفعة **بس لو `payment_id` موجود**، والتحصيل اللي لسه
  // في الطابور معندوش صف على السيرفر — فكانت الدفعة بتفضل على حساب العميل للأبد (الرصيد ٧٠٠٠
  // بدل ١٠٠٠٠، والكشف بيوري «تحصيل شيك» لشيك مرتجع). مني، ١٨ ديسمبر ٢٠٢٦.
  const cancelledCollections = new Set<string>();
  for (const w of writes) {
    if (!w || !w.args) continue;
    if (w.op !== "cheque_return" && w.op !== "cheque_delete") continue;
    const cheque = (w.args as { cheque?: { id?: string; payment_id?: string | null } }).cheque;
    if (!cheque?.id) continue;
    for (const c of writes) {
      if (!c || c.op !== "cheque_collect") continue;
      const collected = (c.args as { cheque?: { id?: string }; paymentId?: string }).cheque;
      if (collected?.id === cheque.id) cancelledCollections.add((c.args as { paymentId?: string }).paymentId ?? cheque.payment_id ?? "");
    }
    if (cheque.payment_id) cancelledCollections.add(cheque.payment_id);
  }
  cancelledCollections.delete("");
  const rowStamp = (row: Payment): number => {
    const raw = (row as { updated_at?: string | null; created_at?: string | null }).updated_at ?? (row as { created_at?: string | null }).created_at;
    const at = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(at) ? at : 0;
  };
  /**
   * التعديل بيتطبّق لو هو أحدث من الصف. الصف اللي اتكتب بعد التعديل (استعادة، مزامنة) بيكسب،
   * والتعديل الجديد اللي لسه ما اتنفذش بيتطبّق زي ما هو.
   */
  const withPatch = (p: Payment) => {
    const hit = patches.get(p.id);
    if (!hit) return p;
    const { at, ...patch } = hit;
    if (Number(at) > 0 && rowStamp(p) > Number(at)) return p;
    return { ...p, ...patch };
  };
  const created = pendingAsPayments(writes)
    .filter((p) => !deleted.has(p.id) && !cancelledCollections.has(p.id))
    .map(withPatch);
  // A voucher that has just landed is on the device and on the server at the same time for a
  // moment: the entry stays until the row is written down, so the same voucher must not be
  // counted twice while both are there.
  const onDevice = new Set(created.map((p) => p.id));
  const rows = (server ?? [])
    .filter((p) => p && !deleted.has(p.id) && !onDevice.has(p.id) && !cancelledCollections.has(p.id))
    .map(withPatch);
  return [...created, ...rows];
}

/**
 * Two lists of vouchers as one, by id: the rows already on screen first, then any that are not
 * among them.
 *
 * A receipt is on the device before it is on the server, and it is on the server a moment before
 * the party's own list has been read back. The screen holds the party's list in its cache, so the
 * row the server confirmed is merged into that cache: without it the voucher leaves the queue the
 * instant it lands and the statement reads as if the money was never collected.
 */
export function mergePayments(rows: Payment[] | undefined, incoming: Payment[] | undefined): Payment[] {
  const have = new Set((rows ?? []).map((p) => p?.id).filter((id): id is string => !!id));
  const extra = (incoming ?? []).filter((p) => p?.id && !have.has(p.id));
  return extra.length ? [...(rows ?? []), ...extra] : (rows ?? []);
}

/** An account saved on the device that has not reached the server yet. */
export type PendingParty = Party & { pending: true };

/**
 * Accounts with the queued edits applied, the queued deletes taken out, and the new ones added.
 *
 * A customer or a supplier made with no connection lives on the device until the signal comes back.
 * A list built from the server's copy alone does not show him, and the man who just wrote him down
 * cannot invoice him - the program reads as if it lost him. Same rule as the invoices and the
 * vouchers: what the queue holds is on the screen, marked as still on its way.
 */
export function applyQueuedPartyWrites(server: Party[], writes: QueuedWrite[], kind: PartyKind): Party[] {
  const type: PartyKind = kind;
  const patches = new Map<string, Partial<Party>>();
  const deleted = new Set<string>();
  const created: Party[] = [];
  for (const w of writes) {
    if (w.op === "party_delete" && w.args.kind === type) deleted.add(w.args.id);
    if (w.op !== "party" || w.args.kind !== type) continue;
    if (w.args.id) patches.set(w.args.id, w.args.payload as Partial<Party>);
    else
      created.push({
        ...(w.args.payload as Omit<Party, "id" | "created_at">),
        id: w.clientId,
        created_at: new Date(w.createdAt).toISOString(),
        pending: true,
      } as PendingParty);
  }
  const withPatch = (p: Party): Party =>
    patches.has(p.id) ? ({ ...p, ...patches.get(p.id), pending: true } as PendingParty) : p;
  const onDevice = new Set(created.map((c) => c.id));
  const rows = server.filter((p) => !deleted.has(p.id) && !onDevice.has(p.id)).map(withPatch);
  return [...created, ...rows];
}

/**
 * العملاء اللي لسه في الطابور: فاتورة مستنية باسم عميل مش في القايمة، فالاسم ده عميل على الجهاز.
 *
 * العميل الجديد بيتعمل في القاعدة **وقت ما الفاتورة توصل** (جوه `save_invoice`)، فأوفلاين هو مش
 * موجود كصف لحد المزامنة — وكان بيغيب عن «العملاء» تمامًا، فاللي بيكتب عميل بيفتكر إن البرنامج
 * ضيّعه (مني، 15 ديسمبر 2026). الصف هنا مبني من الفاتورة نفسها ومعلّم `pending` عشان الشاشة تقول
 * «لسه ما اترفعش».
 */
export function pendingInvoiceParties(
  queue: QueuedInvoice[],
  parties: Party[],
  kind: PartyKind,
): PendingParty[] {
  const supplierSide = kind === "suppliers";
  const known = new Set(parties.map((p) => String(p.name ?? "").trim().toLowerCase()));
  const out: PendingParty[] = [];
  const seen = new Set<string>();
  for (const q of queue) {
    if (q.kind === "update" || q.invoiceSent) continue;
    const type = q.invoice.invoice_type;
    const isSupplier = type === "purchase" || type === "purchase_return";
    if (isSupplier !== supplierSide) continue;
    const name = String(q.invoice.party_name ?? "").trim();
    if (!name || q.invoice.party_id) continue;
    const key = name.toLowerCase();
    if (known.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `pending-party:${q.localId}`,
      name,
      phone: null,
      address: null,
      code: null,
      opening_balance: 0,
      credit_limit: 0,
      price_list_id: null,
      created_at: new Date(q.createdAt).toISOString(),
      pending: true,
    } as PendingParty);
  }
  return out;
}

/** Every account, including the ones still on the device. What the accounts screen reads. */
export function usePartiesWithPending(kind: PartyKind): Party[] {
  const { data } = useSuspenseQuery(partiesQuery(kind));
  const writes = usePendingWrites();
  const queue = usePendingQueue();
  return useMemo(
    () => [...pendingInvoiceParties(queue, data, kind), ...applyQueuedPartyWrites(data, writes, kind)],
    [data, writes, queue, kind],
  );
}

/**
 * نفس القايمة، بس من غير suspense: بترجّع اللي على الجهاز دلوقتي وبتكمّل لوحدها لما الباقي يوصل.
 *
 * **الرئيسية كانت بتعدّ على صفوف القاعدة بس** (٢٤ ديسمبر ٢٠٢٦، عيب ٣١٤): العميل اللي بيتكتب من
 * شاشة الفاتورة بيتعمل عملية في الطابور (`op: "party"`)، والفاتورة بتشيل `party_id` بمعرّف العملية
 * وبتزوّد رصيده في خريطة الأرصدة — والقايمة اللي الرئيسية بتلف عليها مفيهاش الصف، فالكارت كان يقول
 * **0** وشاشة العملاء تقول الرقم الصح لنفس الحساب. الرقم واحد فالمصدر واحد: نفس تجميع
 * `usePartiesWithPending` بالحرف، من غير ما الشاشة تستنى حد.
 */
export function usePartiesWithPendingLoose(kind: PartyKind): Party[] {
  const { data } = useQuery(partiesQuery(kind));
  const writes = usePendingWrites();
  const queue = usePendingQueue();
  const rows = data ?? [];
  return useMemo(
    () => [...pendingInvoiceParties(queue, rows, kind), ...applyQueuedPartyWrites(rows, writes, kind)],
    [rows, writes, queue, kind],
  );
}

/** Expenses with the queued edits applied and the queued deletes taken out. */
export function applyQueuedExpenseWrites(server: Expense[], writes: QueuedWrite[]): Expense[] {
  const patches = new Map<string, Partial<Expense>>();
  const deleted = new Set<string>();
  for (const w of writes) {
    if (w.op === "expense_update") patches.set(w.args.id, w.args.patch as Partial<Expense>);
    else if (w.op === "expense_delete") deleted.add(w.args.id);
  }
  const withPatch = (e: Expense) => (patches.has(e.id) ? { ...e, ...patches.get(e.id) } : e);
  const created = pendingAsExpenses(writes).filter((e) => !deleted.has(e.id)).map(withPatch);
  const rows = server.filter((e) => !deleted.has(e.id)).map(withPatch);
  return [...created, ...rows];
}

/**
 * The rows deleted on the device and not sent yet: the row leaves the screen in the same tap it was
 * deleted in, whether the connection is there or not.
 */
export function pendingDeletedIds(
  writes: QueuedWrite[],
  op:
    | "category_delete"
    | "price_list_delete"
    | "quotation_delete"
    | "order_delete"
    | "promotion_delete"
    | "warehouse_delete",
): Set<string> {
  const ids = new Set<string>();
  for (const w of writes) if (w.op === op) ids.add(w.args.id);
  return ids;
}

export function applyDeletes<T extends { id: string }>(rows: T[], ids: Set<string>): T[] {
  return ids.size === 0 ? rows : rows.filter((r) => !ids.has(r.id));
}

/**
 * سعر الشراء اللي فواتير الشراء المعلّقة (اللي في الطابور) بتكتبه على كارت الصنف.
 *
 * نفس قاعدة السيرفر بالحرف (`_write_invoice_items`): نوع `purchase` وسعر بند فوق الصفر →
 * `cost_price = price / unit_factor`، والمرتجع ما بيغيّرش التكلفة، وبند بسعر صفر ما بيمسحش السعر القديم.
 * من غيرها الصنف بيفضل بسعره القديم بعد فاتورة الشراء لحد ما ليستة الأصناف تترجع من السيرفر — وده
 * «سعر قديم مكتوب» اللي مينا شافه على «بطاطس فارم ٢.٥» (١٦ ديسمبر ٢٠٢٦).
 */
export function pendingPurchaseCosts(
  pending: Array<{
    invoice_type: InvoiceType;
    created_at?: string | null;
    invoice_items?: Array<{ product_id?: string | null; price?: number | null; unit_factor?: number | null; discount?: number | null }> | null;
  }>,
): Map<string, number> {
  const newest = new Map<string, { at: string; cost: number }>();
  for (const inv of pending) {
    if (inv.invoice_type !== "purchase") continue;
    const at = String(inv.created_at ?? "");
    for (const it of inv.invoice_items ?? []) {
      const id = it.product_id;
      if (!id) continue;
      const price = Number(it.price) || 0;
      if (!(price > 0)) continue;
      const factor = Number(it.unit_factor) || 1;
      // **التكلفة بعد خصم السطر** — نفس اللي السيرفر بيكتبه في `_write_invoice_items`
      // (`price * (1 - disc/100) / factor`). الطابور كان بيقسم السعر **قبل** الخصم، فشراء
      // ١٠ كراتين × ٦٠٠ بخصم ١٠٪ (المدفوع ٥٬٤٠٠) كان بيسجّل ١٢ للقطعة بدل ١٠٫٨: الربح على
      // بيعة كرتونة بـ٧٠٠ يطلع ١٠٠ بدل ١٦٠، وسعر الشراء على الكارت يتغيّر لوحده لما الطابور
      // يتزامن (١٨ ديسمبر ٢٠٢٦).
      const disc = Math.min(Math.max(Number(it.discount) || 0, 0), 100);
      // ٤ خانات زي السيرفر بالحرف (round(...,4)): الرقم اللي على الكارت هو اللي بيحسب الربح.
      const cost = factor > 0 ? Math.round(((price * (1 - disc / 100)) / factor) * 10000) / 10000 : price;
      const prev = newest.get(id);
      if (!prev || at >= prev.at) newest.set(id, { at, cost });
    }
  }
  return new Map([...newest].map(([id, v]) => [id, v.cost]));
}

/** Product list with the stock effect of queued invoices applied (display only; the server stays the truth). */
/** حركات المخزون اللي تعديلات الطابور بتعملها — الفرق المحسوب وقت الحفظ. */
function queuedEditMovements(queue: QueuedInvoice[]): StockMovement[] {
  const out: StockMovement[] = [];
  for (const q of queue) {
    if (q.kind !== "update" || !q.stockDelta) continue;
    for (const d of q.stockDelta) {
      out.push({ productId: d.product_id, warehouseId: q.invoice.warehouse_id ?? null, qty: d.delta, source: "invoice" });
    }
  }
  return out;
}

/**
 * **صف الطابور الخام زي ما هو على الجهاز** (٢٨ ديسمبر ٢٠٢٦، `tsc` عند الوالد: `Property 'invoice' does
 * not exist on type 'PendingInvoice'`).
 *
 * اللي بيوصل الدالة فعليًا صفوف الطابور (`QueuedInvoice`: `{ localId, invoice, items }`)، مش الشكل
 * المسطّح (`PendingInvoice`) — والكود كان بيقرا `inv.invoice` وهو مش في النوع، فـ`tsc` كان شايف
 * عيب حقيقي. النوع هنا بيقول الحقيقة: الشكلين ممكنين، والحقول الناقصة اختيارية.
 */
type PendingStockRow = PendingInvoice & {
  invoice?: { invoice_type?: InvoiceType; warehouse_id?: string | null; stock_applied?: boolean } | null;
  items?: InvoiceItem[];
};

export function applyPendingStock(
  products: Product[],
  pending: PendingStockRow[],
  writes: QueuedWrite[] = [],
  queue: QueuedInvoice[] = [],
  /**
   * **الحركة العكسية للحذف تتحسب مرة واحدة بس** (٢٤ ديسمبر ٢٠٢٦): الفاتورة المحذوفة بتتشال من
   * القايمة اللي الشاشة بتحسب عليها، فحركتها الأصلية ما بقتش موجودة. لو الحركة العكسية اتضافت كمان،
   * الرجوع بيتحسب مرتين: صنف ٢٠ → بيع ٢ → حذف كان بيطلع **٢٢** بدل ٢٠.
   *
   * الدالة دي بتستقبل معرّفات المستندات اللي حركتها **لسه بتتحسب** فوق الرقم المخزّن. العكس بيتضاف
   * للحذف اللي أصله لسه في الحساب بس. لو مش متبعتة (نداء قديم)، السلوك القديم زي ما هو.
   */
  appliedDocIds?: Set<string>,
): Product[] {
  const reversals = queuedDeleteMovements(writes, appliedDocIds);
  /**
   * **المستند المعلّم «اتطبّق على الرصيد» ما بيتعدّش تاني** (٢٨ ديسمبر ٢٠٢٦، قرار مينا: «الصح رقم
   * المخزون»). `markQueuedStockApplied` بيعلّم الفاتورة في الطابور بعد ما الحفظ يكتب `products.qty`،
   * وكانت بتتحسب هنا كمان — فالصنف ١٢٤ يطلع ١٬٩٥٤. نفس قاعدة `invoiceDeltas`.
   */
  const movements = [
    ...pending
      /**
       * **الصف اللي مالوش `invoice` ما يعدّيش** (٢٨ ديسمبر ٢٠٢٦، بوابة: شاشة التعديل والقايمة بتوقعوا).
       * التعبير القديم `(inv.invoice)?.stock_applied !== true` بيرجع `true` لما `inv.invoice` مش
       * موجود، فالصف بيعدّي لـ`invoiceStockMovements(undefined)` وتقع على `invoice_type`.
       */
      /**
       * **الصف المسطّح هو اللي بيوصل فعلًا** (٣١ ديسمبر ٢٠٢٦، عيب مقاس: «فاتورة المشتريات مش بتزوّد
       * المخزون» على مسار الأوفلاين).
       *
       * `usePendingInvoices()` بترجّع `pendingAsInvoices(queue)` — صفوف الحقول فيها على المستوى الأول
       * (`invoice_type` · `stock_applied` · `invoice_items`) و**مفيش `.invoice`**. الفلتر القديم كان
       * بيشترط `!!inv.invoice`، فكل صف بيتشال: فاتورة اتحفظت أوفلاين ما بتحرّكش المخزون لحد ما تتبعت.
       * الكومنت اللي فوقه كان بيقول إن اللي بيوصل هو `{ localId, invoice, items }` — وده مش صح.
       *
       * القاعدة دلوقتي: المستند = `inv.invoice ?? inv` (الشكلين مقبولين)، والحماية اللي الفلتر
       * اتحطّ عشانها — صف مالوش مستند خالص — لسه شغالة، والمستند المعلّم «اتطبّق» لسه ما بيتعدّش.
       */
      .map((row) => {
        const doc = (row.invoice ?? row) as {
          invoice_type?: InvoiceType;
          warehouse_id?: string | null;
          stock_applied?: boolean;
        } | null;
        return { doc, items: (row.items ?? row.invoice_items ?? []) as InvoiceItem[] };
      })
      .filter(
        (row): row is { doc: { invoice_type: InvoiceType; warehouse_id?: string | null; stock_applied?: boolean }; items: InvoiceItem[] } =>
          !!row.doc && !!row.doc.invoice_type && row.doc.stock_applied !== true,
      )
      .flatMap((row) => invoiceStockMovements(row.doc, row.items)),
    ...reversals,
  ];
  // تعديل فاتورة محفوظة: الفرق بس (القديم مقابل الجديد). الفاتورة الأصلية متضمّنة في `products.qty`
  // بالفعل، فلو ما اتضافش الفرق هنا المخزون يفضل زي ما هو والفاتورة تقول كمية تانية.
  const edits = queuedEditMovements(queue);
  if (edits.length > 0) movements.push(...edits);
  // **الجرد المعدود هو الكمية، مش فرق عليها**: الشاشة بتاعة الجرد بتحط الرقم المعدود على الصنف
  // لحظة الاعتماد، فلو اتضاف الفرق هنا كمان الجرد بيتخصم مرتين (١٩ ديسمبر ٢٠٢٦).
  const counted = pendingCountQuantities(writes);
  // فاتورة الشراء المعلّقة بتغيّر الكمية **وسعر الشراء** على الكارت: الاتنين في نفس اللحظة اللي
  // الفاتورة بتتحفظ فيها، أوفلاين كمان. قبل كده كان الكمية بس، فالصنف يفضل بسعره القديم بعد فاتورة
  // شراء لحد ما ليستة الأصناف تترجع من السيرفر (مينا، ١٦ ديسمبر ٢٠٢٦).
  const costs = pendingPurchaseCosts(pending);
  if (movements.length === 0 && costs.size === 0 && counted.size === 0) return products;
  const delta = productDeltas(movements);
  return products.map((p) => {
    const change = delta.get(p.id);
    const cost = costs.get(p.id);
    const count = counted.get(p.id);
    if (change === undefined && cost === undefined && count === undefined) return p;
    return {
      ...p,
      // العدد المعدود بيكسب: الفواتير اللي قبله محسوبة فيه، واللي بعده بتتضاف على الأصناف التانية.
      ...(count !== undefined ? { qty: count } : change === undefined ? {} : { qty: Number(p.qty) + change }),
      ...(cost === undefined ? {} : { cost_price: cost }),
    };
  });
}

/**
 * The orders whose invoice is still on the device. Converting one of them again would make a second
 * invoice for the same sale, so the orders screen holds them until the queue sends them.
 */
export function usePendingOrderIds(): Set<string> {
  const [uid, setUid] = useState<string | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => {
      if (alive) setUid(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () =>
      setIds(readQueue(uid).filter((q) => !!q.orderId && !q.invoiceSent).map((q) => q.orderId as string));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return useMemo(() => new Set(ids), [ids]);
}

/** The quotations whose invoice is still on the device: converting one again would invoice it twice. */
export function usePendingQuotationIds(): Set<string> {
  const [uid, setUid] = useState<string | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => {
      if (alive) setUid(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () =>
      setIds(readQueue(uid).filter((q) => !!q.quotationId && !q.invoiceSent).map((q) => q.quotationId as string));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return useMemo(() => new Set(ids), [ids]);
}

/** The queued invoices of the signed-in user; updates when the queue changes. */
export function usePendingQueue(): QueuedInvoice[] {
  const [uid, setUid] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedInvoice[]>([]);
  useEffect(() => {
    let alive = true;
    // The device knows who is signed in; the auth API does not answer with no connection.
    void currentUserId().then((id) => {
      if (alive) setUid(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    const read = () => setQueue(readQueue(uid));
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [uid]);
  return queue;
}

/** The queued invoices as rows the screens can show. */
export function usePendingInvoices(): PendingInvoice[] {
  const queue = usePendingQueue();
  return useMemo(() => pendingAsInvoices(queue), [queue]);
}

/** Server invoices with every queued write laid over them: new, edited and deleted. */
export function useInvoicesWithPending(): Invoice[] {
  const { data } = useSuspenseQuery(invoicesQuery());
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  return useMemo(() => applyQueuedInvoiceWrites(data, queue, writes), [data, queue, writes]);
}

/**
 * **نفس القايمة من غير تعليق الرسم** (٢٧ ديسمبر ٢٠٢٦، قياس CDP: `first-paint` ١٠٨ مللي · `FCP` ٢٥٢٤
 * مللي على دامب مينا، و٣٥٦ مللي على تخزين فاضي — يعني التعليق من قراءة الفواتير نفسها).
 *
 * `useSuspenseQuery` بيحبس أول رسم لحد ما قايمة الفواتير (١٠٬٨٠٥ صف) تتقرا وتتفك. الرئيسية مش
 * محتاجة تحبس: هي بتعرض لقطة محفوظة، ولو مفيش لقطة تعرض صفر مدة أجزاء من الثانية. الشاشات التانية
 * بتفضل على النسخة المعلّقة زي ما هي.
 */
export function useInvoicesWithPendingLoose(opts: { enabled?: boolean } = {}): Invoice[] {
  /**
   * **القايمة كلها مش بتحمّل لما القاعدة تكفي** (٢٧ ديسمبر ٢٠٢٦): الرئيسية كانت بتقرا كل الفواتير
   * في الرام عشان تطلع بيع اليوم/الشهر والعدّاد — ~٦ كيلو لكل فاتورة، والقايمة بتفضل محجوزة.
   * الشاشة اللي بقت تاخد الأرقام من القاعدة بتمرّر `enabled: false`، والقايمة تفضل للاحتياطي.
   */
  const { data } = useQuery({ ...invoicesQuery(), placeholderData: EMPTY_INVOICES, enabled: opts.enabled !== false });
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  return useMemo(() => applyQueuedInvoiceWrites(data ?? EMPTY_INVOICES, queue, writes), [data, queue, writes]);
}

const EMPTY_WRITES: QueuedWrite[] = [];

/** الطابور بيتغيّر لما حد يكتب فيه: حدث واحد، ومشترك واحد لكل الشاشات. */
function subscribeWrites(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("oqueue-change", onChange);
  return () => window.removeEventListener("oqueue-change", onChange);
}

/**
 * الكتابات اللي مستنية على الجهاز — **بتتقرا من التخزين وقت الرسم**، مش من حالة قديمة.
 *
 * العيب اللي ده بيقفله (٢٠ ديسمبر ٢٠٢٦): الحالة كانت بتتحدّث على `oqueue-change` بس. والحفظ بيرسم
 * الشاشة قبل الحدث، فالرسمة اللي بعد «حفظ» كانت بتقرا مصفوفة فاضية: العميل يكتب رصيد افتتاحي ١٠٠،
 * يشوف «اتحفظ»، والرقم ما يتحركش. ونفس السبب كان في ٤٢ مكان بيستخدموا الهوك، كل واحد بحالته.
 *
 * وحالتين تانيين بيقفلهم كمان: الحفظ **أثناء دورة مزامنة شغالة** (الدورة بتأجّل `oqueue-change`
 * لآخرها)، والحفظ **قبل ما المستمع يتركّب** (أول رسمة). في الحالتين القراءة وقت الرسم بترجع الصف
 * الصح، بدل ما الشاشة تستنى حدث جاي بعدين.
 *
 * `useSyncExternalStore` بيقرا `getSnapshot` **وقت الرسم**، فالحالة دايماً هي اللي في التخزين، وكل
 * الشاشات بتقرا نفس المصدر في نفس اللحظة. والمرجع ثابت (`readWrites` بيحفظ المصفوفة) فمفيش
 * إعادة رسم لا نهائية.
 */
export function usePendingWrites(): QueuedWrite[] {
  // الـid من الجهاز فورًا: أول رسمة بتبقى على الطابور الصح بدل ما تستنى `currentUserId`.
  const [uid, setUid] = useState<string | null>(() => storedUserId());
  useEffect(() => {
    if (uid) return undefined;
    let alive = true;
    void currentUserId().then((id) => { if (alive && id) setUid(id); });
    return () => { alive = false; };
  }, [uid]);
  const snapshot = useCallback(() => (uid ? readWrites(uid) : EMPTY_WRITES), [uid]);
  const server = useCallback(() => EMPTY_WRITES, []);
  return useSyncExternalStore(subscribeWrites, snapshot, server);
}

/**
 * A receipt or a payment saved with no connection: the device gave it its id before the first
 * attempt, so it can be listed, opened and printed exactly like one that reached the server.
 */
export function pendingAsPayments(writes: QueuedWrite[]): Payment[] {
  return writes
    .filter((w) => !!w && !!w.args)
    .filter((w) => w.op === "payment" || w.op === "cheque_collect")
    .map((w) => {
      // A cheque collected with no connection is money on the customer's account now, not after the
      // sync: the balance has to move the moment the shop sees «محصل».
      if (w.op === "cheque_collect") {
        const c = w.args.cheque;
        return {
          id: w.args.paymentId,
          party_type: "customer",
          party_id: c.customer_id,
          party_name: c.customer_name,
          amount: Number(c.amount) || 0,
          direction: "in",
          method: "شيك",
          reference: c.cheque_number,
          notes: c.notes ?? null,
          branch_id: w.branchId ?? null,
          // يوم التحصيل هو يوم ما اتسجل على الجهاز، مش يوم الاستحقاق المكتوب على الشيك. السيرفر
          // بيحط `collectedOn()` (النهاردة، `data.ts:1824`)، فكان الشيك المعلّق أوفلاين بيدخل في
          // كاش يوم تاني، ولما يتزامن الرقم ينتقل ليوم مختلف.
          created_at: chequeDay(cairoDay(new Date(w.createdAt))),
        };
      }
      return {
        ...(w as Extract<QueuedWrite, { op: "payment" }>).args,
        branch_id: w.branchId ?? null,
        id: w.clientId,
        created_at: new Date(w.createdAt).toISOString(),
      };
    }) as Payment[];
}

/**
 * الدفعة الزيادة اللي اتحفظت جنب فاتورة قديمة، كسند لوحده.
 *
 * من ١١ ديسمبر ٢٠٢٦ مفيش حاجة بتعمل `extraPayment`: الفاتورة بتحمل المدفوع كله، والزيادة بتفضل
 * رصيد للطرف. بس الأجهزة اللي عليها فاتورة من قبل كده لسه بتلغيها كسند لما تتزامن (`offline-queue`
 * بيبعت `sendPayment(entry.extraPayment)`)، فالشاشة لازم تعرضها بنفس الشكل: سند على الحساب، مش
 * رقم مضاف على «مدفوع» الفاتورة (عيب ١١، ١٨ ديسمبر ٢٠٢٦).
 */
export function pendingExtraPayments(queue: QueuedInvoice[]): Payment[] {
  return queue
    .filter((q) => !!q.extraPayment && !q.invoiceSent)
    .map((q) => {
      const x = q.extraPayment!;
      return {
        id: x.id ?? `extra-${q.localId}`,
        party_type: x.party_type,
        party_id: x.party_id,
        party_name: x.party_name,
        amount: Number(x.amount) || 0,
        direction: x.party_type === "customer" ? "in" : "out",
        method: x.method ?? null,
        reference: x.reference ?? null,
        notes: x.notes ?? null,
        branch_id: q.branchId ?? null,
        created_at: new Date(q.createdAt).toISOString(),
      } as Payment;
    });
}

export function pendingAsExpenses(writes: QueuedWrite[]): Expense[] {
  return writes
    .filter((w) => w.op === "expense")
    .map((w) => ({
      ...(w as Extract<QueuedWrite, { op: "expense" }>).args,
      branch_id: w.branchId ?? null,
      id: w.clientId,
      created_at: new Date(w.createdAt).toISOString(),
      // سبب آخر محاولة، و«مش بتتبعت» لما تبقى محتاجة تدخّل — عشان الشاشة تقوله بدل ما تسكت.
      lastError: w.lastError ?? null,
      stuck: !!w.stuck,
    })) as unknown as Expense[];
}

/** حالة مزامنة كل سند على الجهاز: «مترفع» / «مستني» / «مش مترفع» + السبب. */
export function usePaymentSyncMap(): Record<string, { sync: string; error?: string | null }> {
  const [map, setMap] = useState<Record<string, { sync: string; error?: string | null }>>({});
  useEffect(() => {
    let alive = true;
    const read = () => {
      void (async () => {
        const uid = await currentUserId();
        if (!uid) return;
        if (alive) setMap(readPaymentSync(uid));
      })();
    };
    read();
    if (typeof window === "undefined") return undefined;
    window.addEventListener("payments-local-change", read);
    window.addEventListener("oqueue-change", read);
    return () => {
      alive = false;
      window.removeEventListener("payments-local-change", read);
      window.removeEventListener("oqueue-change", read);
    };
  }, []);
  return map;
}

export function usePendingPayments(): Payment[] {
  const writes = usePendingWrites();
  const local = useLocalPendingPayments();
  const queue = usePendingQueue();
  return useMemo(() => {
    // الصف المحلي أولًا (هو اللي فيه حالة المزامنة)، وبعده اللي في الطابور — بالـid مرة واحدة.
    const seen = new Set<string>();
    const out: Payment[] = [];
    for (const p of [...local, ...pendingAsPayments(writes), ...pendingExtraPayments(queue)]) {
      if (p?.id) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
      }
      out.push(p);
    }
    return out;
  }, [writes, local, queue]);
}

/**
 * معرّف الدفعة اللي اتعملت لما الشيك ده اتحصّل على الجهاز ولسه في الطابور.
 *
 * الشيك اللي اتحصّل أوفلاين صفه على السيرفر لسه «تحت التحصيل» ومعندوش `payment_id`، فالارتجاع
 * أو الحذف بعده كان بيدور على دفعة مش موجودة ويسيبها على حساب العميل (مني، ١٨ ديسمبر ٢٠٢٦).
 */
export function queuedCollectPaymentId(writes: QueuedWrite[], chequeId: string): string | undefined {
  for (const w of writes) {
    if (!w || w.op !== "cheque_collect") continue;
    const a = w.args as unknown as { cheque?: { id?: string }; paymentId?: string };
    if (a?.cheque?.id === chequeId && a.paymentId) return a.paymentId;
  }
  return undefined;
}

/**
 * الشيكات اللي لسه على الجهاز، مدموجة على اللي على السيرفر.
 *
 * الشيك بيتسجل على الجهاز الأول (زي أي مستند)، بس القايمة كانت بتقرا من السيرفر بس — فشيك
 * اتسجل بلا نت كان بيختفي من الشاشة بعد ما يقول «اتسجل». دلوقتي بيظهر، والتعديل بيتطبق على
 * صفه، والمسح بيشيله، لحد ما الطابور يخلص.
 */
export function applyQueuedChequeWrites(server: Cheque[], writes: QueuedWrite[]): Cheque[] {
  const deleted = new Set<string>();
  const patches = new Map<string, Record<string, unknown>>();
  const fresh: Cheque[] = [];
  for (const w of writes) {
    if (!w || !w.args) continue;
    if (w.op === "cheque") {
      const d = w.args as unknown as Record<string, unknown>;
      fresh.push({
        id: w.qid,
        customer_id: (d["customer_id"] as string | null) ?? null,
        customer_name: (d["customer_name"] as string | null) ?? null,
        amount: Number(d["amount"]) || 0,
        cheque_number: (d["cheque_number"] as string | null) ?? null,
        bank: (d["bank"] as string | null) ?? null,
        due_date: String(d["due_date"] ?? ""),
        status: "pending" as Cheque["status"],
        notes: (d["notes"] as string | null) ?? null,
        created_at: new Date(w.createdAt).toISOString(),
        branch_id: null,
      });
    } else if (w.op === "cheque_update") {
      const a = w.args as unknown as { id?: string; patch?: Record<string, unknown> };
      if (a?.id && a.patch) patches.set(a.id, a.patch);
    } else if (w.op === "cheque_delete") {
      const a = w.args as unknown as { cheque?: { id?: string } };
      if (a?.cheque?.id) deleted.add(a.cheque.id);
    } else if (w.op === "cheque_collect") {
      // **التحصيل الأوفلاين كان مش بيتطبّق على صف السيرفر**: الشيك يفضل «تحت التحصيل» والدفعة
      // محسوبة في الرصيد، فزرار «اتحصل» بيرجع يظهر والضغطة التانية بتخصم تاني — عميل عليه ١٠٠٠٠
      // وشيك ٣٠٠٠ بقى ٤٠٠٠ بعد الضغطتين (مني، ١٨ ديسمبر ٢٠٢٦).
      const a = w.args as unknown as { cheque?: Cheque; paymentId?: string };
      const c = a?.cheque;
      if (c?.id) {
        patches.set(c.id, {
          status: "collected",
          collected_at: c.collected_at ?? chequeDay(cairoDay(new Date(w.createdAt))),
          returned_at: null,
          payment_id: a.paymentId ?? c.payment_id ?? null,
        });
      }
    } else if (w.op === "cheque_return") {
      const a = w.args as unknown as { cheque?: Cheque };
      const c = a?.cheque;
      if (c?.id) patches.set(c.id, { status: "returned", returned_at: new Date(w.createdAt).toISOString(), collected_at: null, payment_id: null });
    }
  }
  const rows = server
    .filter((c) => !deleted.has(c.id))
    .map((c) => (patches.has(c.id) ? ({ ...c, ...patches.get(c.id) } as Cheque) : c));
  return [...fresh, ...rows];
}

/**
 * العروض اللي لسه على الجهاز: عرض اتضاف بلا نت بيظهر في القايمة، والمسح بيشيله.
 * نفس حكاية الشيكات: الحفظ بيقول «تم» والقايمة كانت بتقرا من السيرفر بس.
 */
export function applyQueuedPromotionWrites(server: Promotion[], writes: QueuedWrite[]): Promotion[] {
  const deleted = new Set(pendingDeletedIds(writes, "promotion_delete"));
  const fresh: Promotion[] = [];
  for (const w of writes) {
    if (!w || !w.args || w.op !== "promotion") continue;
    const d = w.args as unknown as Record<string, unknown>;
    fresh.push({
      id: w.qid,
      product_id: String(d["product_id"] ?? ""),
      name: String(d["name"] ?? ""),
      min_qty: Number(d["min_qty"]) || 0,
      kind: (d["kind"] as Promotion["kind"]) ?? "percent",
      value: Number(d["value"]) || 0,
      starts_on: (d["starts_on"] as string | null) ?? null,
      ends_on: (d["ends_on"] as string | null) ?? null,
      active: d["active"] !== false,
      created_at: new Date(w.createdAt).toISOString(),
    });
  }
  return [...fresh, ...server.filter((p) => !deleted.has(p.id))];
}

export function useVisitsWithPending(): Visit[] {
  const { data } = useSuspenseQuery(visitsQuery());
  const writes = usePendingWrites();
  return useMemo(() => applyQueuedVisitWrites(data, writes), [data, writes]);
}

export function useStockMovementsWithPending(productId: string): StockLog[] {
  const { data } = useQuery({ ...stockMovementsQuery(productId), enabled: !!productId });
  const writes = usePendingWrites();
  /**
   * **سجل الجهاز** (٢٩ ديسمبر ٢٠٢٦): الافتتاحي والتسوية بيتكتبوا على الجهاز ومش بيروحوا للسيرفر،
   * فالكشف ما كانش هيشوفهم — والوالد طلب إن التسوية تظهر بسببها. القراءة محلية ومحدودة بالصنف.
   */
  const deviceLedger = useQuery({
    queryKey: ["device_ledger", productId],
    enabled: !!productId,
    queryFn: async () => {
      const uid = storedUserId();
      if (!uid) return [] as StockLog[];
      const rows = await readMovements(uid).catch(() => []);
      return ledgerLogRows(rows, productId);
    },
  });
  /**
   * **السجل بتاع الصنف بس** (٢٨ ديسمبر ٢٠٢٦، قياس على جهاز مينا: الصنف الواحد عنده صف سجل واحد في
   * القاعدة، والشاشة بتبني ٧٦١ صف — ٧٠٤ (كل سجل المخزن) + ٥٧ (الطابور)). السلسلة كانت بتتغذّى على
   * سجل المخزن كله، فما تقفلش على رصيد الصنف و«الرصيد بعد» يطلع ٠ في كل سطر.
   * الفلتر هنا على المصدرين: صفوف القاعدة وصفوف الطابور.
   */
  return useMemo(() => {
    const mine = (r: StockLog) => String((r as { product_id?: string | null }).product_id ?? "") === String(productId);
    const base = dedupeStockLog(applyQueuedStockMovements((data ?? []).filter(mine), writes).filter(mine));
    // الترحيل بيتضاف مرة واحدة بالمعرّف: الصف اللي جاي من السيرفر ما يتكررش.
    const have = new Set(base.map((r) => String(r.id)));
    const extra = (deviceLedger.data ?? []).filter((r) => !have.has(String(r.id)));
    return extra.length === 0 ? base : [...base, ...extra];
  }, [data, writes, productId, deviceLedger.data]);
}

export function usePendingExpenses(): Expense[] {
  const writes = usePendingWrites();
  return useMemo(() => pendingAsExpenses(writes), [writes]);
}

/** Warehouses made on the device: they belong in the list and in every picker at once. */
/**
 * A visit recorded with no connection.
 *
 * The screen used to put the row in its own cache and nothing else, so the visit was on the list
 * until the page was reloaded - and a rep reloads in the street, where the queue is still waiting.
 * It is read from the queue now, the same way an expense or a voucher is, so it survives a reload
 * and leaves the list exactly once, when the server has it.
 */
export function pendingAsVisits(writes: QueuedWrite[]): Visit[] {
  return writes
    .filter((w) => w.op === "visit")
    .map((w) => {
      const args = (w as Extract<QueuedWrite, { op: "visit" }>).args;
      return {
        id: w.clientId,
        customer_id: args.customer_id,
        customer_name: args.customer_name,
        note: args.note ?? null,
        visited_at: new Date(w.createdAt).toISOString(),
      } as Visit;
    });
}

/** What the visits screen draws: the rows the server has, plus the ones still on the device. */
export function applyQueuedVisitWrites(server: Visit[], writes: QueuedWrite[]): Visit[] {
  return [...pendingAsVisits(writes), ...server];
}

/**
 * Stock log lines still on the device.
 *
 * A count approved with no signal writes its line to the queue with the count itself, so the item's
 * movement screen shows the change the moment it is made - and keeps showing it after a reload,
 * because it is read from the queue and not from the screen's own cache.
 */
export function pendingAsStockMovements(writes: QueuedWrite[]): StockLog[] {
  /**
   * **الجرد حركة في السجل** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): صف الجرد بيتحفظ كـ`stock_count`، والدالة كانت
   * بتحوّل `stock_movement` بس — فالجردة ما كانتش بتظهر كسطر، والسلسلة تحسب فرقها على الافتتاحي
   * (بقى +18 بدل +20). كل عدّ بيدخل هنا كسطر «جرد» بالكمية اللي قبل واللي بعد.
   */
  /**
   * **الجردة الواحدة سطر واحد، مش سطرين** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: جردة «دبوس كوكي» 3←2 كتبت
   * «جرد 0←2 (+2)» و«جرد 3←2 (−1)» في نفس الدقيقة، والرصيد قفز 2 ← 416 ← 3 ← 2).
   *
   * من ٢٤ ديسمبر الاعتماد بيكتب **صف حركة صريح** (`stock_movement` بـ`kind:"count"`، و«قبل/بعد»
   * محسوبين بـ`countBase` من المسودة/الشاشة/المخزّن) **ومعاه** صف `stock_count` للأمر. والتحويل هنا
   * كان بيعمل من الاتنين سطرين: سطر الأمر بـ`base` (اللي بياخده من `countServerBase` على المخزّن،
   * وممكن يطلع ٠ لو الصنف مش في مخزون الجهاز) وسطر الحركة بالأرقام الصح. الاتنين مختلفين في
   * «قبل/بعد»، فـ`dedupeStockLog` ما بتدمجهمش (بتدمج المتطابقين بس)، والنتيجة سطرين لعدّة واحدة
   * ورقم بيقفز.
   *
   * القاعدة: لو فيه صف حركة صريح لنفس الصنف في نفس اللحظة تقريبًا، **هو** السطر — والأمر بيسكت.
   * الصف المتحوّل من الأمر بيفضل للجردات القديمة اللي اتكتبت قبل ما الصف الصريح يتولد.
   */
  const movements = pendingAsStockMovementsOf(writes);
  const at = (r: { created_at?: string }) => new Date(String(r.created_at ?? 0)).getTime();
  const counts = writes
    .filter((w): w is Extract<QueuedWrite, { op: "stock_count" }> => w.op === "stock_count")
    .map((w) => {
      const before = Number(w.args.base ?? 0) || 0;
      const after = Number(w.args.qty ?? 0) || 0;
      return {
        id: w.clientId,
        client_id: w.clientId,
        product_id: w.args.id,
        warehouse_id: w.args.warehouseId ?? null,
        qty_before: before,
        qty_after: after,
        delta: Math.round((after - before) * 1000) / 1000,
        kind: "count",
        note: null,
        reference: null,
        created_at: new Date(w.createdAt).toISOString(),
      } as unknown as StockLog;
    })
    .filter((row) => {
      const t = at(row);
      const covered = movements.some(
        (m) =>
          String(m.product_id ?? "") === String(row.product_id ?? "") &&
          String(m.kind ?? "") === "count" &&
          Math.abs(at(m) - t) <= 120_000,
      );
      return !covered;
    });
  return [...counts, ...movements];
}

function pendingAsStockMovementsOf(writes: QueuedWrite[]): StockLog[] {
  return writes
    .filter((w) => w.op === "stock_movement")
    .map((w) => {
      const args = (w as Extract<QueuedWrite, { op: "stock_movement" }>).args;
      return {
        id: w.clientId,
        client_id: w.clientId,
        product_id: args.product_id,
        warehouse_id: args.warehouse_id ?? null,
        qty_before: Number(args.qty_before) || 0,
        qty_after: Number(args.qty_after) || 0,
        delta: Number(args.delta) || 0,
        kind: args.kind,
        note: args.note ?? null,
        reference: args.reference ?? null,
        created_at: new Date(w.createdAt).toISOString(),
      } as unknown as StockLog;
    });
}

/** One item's log: the lines the server has, plus the ones still on the device, newest first. */
export function applyQueuedStockMovements(server: StockLog[], writes: QueuedWrite[]): StockLog[] {
  return [...pendingAsStockMovements(writes), ...server].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/**
 * **السطر الواحد بيتعرض مرة واحدة** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على 565b173b: «جرد ١١١ ← ١٠٠» و«جرد
 * ١٠٠ ← ١٢٤» كل واحد ظاهر مرتين، والصنف عنده صف واحد في `stock_movements`).
 *
 * الصفوف بتيجي من مكانين مختلفين: صف القاعدة (اللي بيتسجل بـ`qty_before/qty_after` فاضيين) وصف
 * الطابور (اللي فيه «قبل/بعد» محسوبين على الجهاز). نفس الجردة بتبقى في الاتنين، وبتتعرض مرتين
 * وبتتحسب مرتين في السلسلة، فما تقفلش على الرصيد المخزّن.
 *
 * الترتيب: الأولوية لصف الطابور (اللي فيه الرقمين)، والصف اللي بلا «قبل/بعد» بيتشال لو فيه صف تاني
 * لنفس الصنف في نفس الدقيقة تقريبًا — لأنه نفس الحركة من غير أرقام.
 */
export function dedupeStockLog(rows: StockLog[]): StockLog[] {
  const at = (r: StockLog) => new Date(String(r.created_at ?? 0)).getTime();
  const hasPair = (r: StockLog) => Number.isFinite(Number(r.qty_before)) && Number.isFinite(Number(r.qty_after));
  const seenId = new Set<string>();
  const seenPair = new Set<string>();
  const out: StockLog[] = [];
  for (const r of rows) {
    const id = String((r as { id?: string; client_id?: string }).id ?? (r as { client_id?: string }).client_id ?? "");
    if (id && seenId.has(id)) continue;
    if (hasPair(r)) {
      /**
       * **مش بنفرّق بالنوع** (٢٨ ديسمبر ٢٠٢٦): نفس الجردة بتتكتب مرتين في الطابور — `stock_count`
       * و`stock_movement` بنفس اللحظة وبنفس «قبل/بعد» (مقاس على ملفه: ١١١←١٠٠ و١٠٠←١٢٤ كل واحدة
       * مرتين). النوع في المفتاح كان بيخلّي الاتنين يفضلوا.
       */
      const pair = `${Number(r.qty_before)}|${Number(r.qty_after)}|${Math.round(at(r) / 60000)}`;
      if (seenPair.has(pair)) continue;
      seenPair.add(pair);
    }
    if (id) seenId.add(id);
    out.push(r);
  }
  // صف بلا «قبل/بعد» جنبه صف بنفس اللحظة تقريبًا: نفس الحركة، واللي فيه الأرقام هو اللي يفضل.
  return out.filter((r) => {
    if (hasPair(r)) return true;
    const t = at(r);
    return !out.some((o) => o !== r && hasPair(o) && String(o.kind) === String(r.kind) && Math.abs(at(o) - t) <= 120_000);
  });
}

export function pendingAsWarehouses(writes: QueuedWrite[]): Warehouse[] {
  return writes
    .filter((w) => w.op === "warehouse")
    .map((w) => {
      const args = (w as Extract<QueuedWrite, { op: "warehouse" }>).args;
      return { id: w.clientId, name: args.name, kind: "vehicle" as const, member_id: args.memberId, created_at: new Date(w.createdAt).toISOString() };
    });
}

/** Orders made on the device: they belong in the list before they reach the server. */
export function pendingAsOrders(writes: QueuedWrite[]): Order[] {
  return writes
    .filter((w) => w.op === "order")
    /**
     * **الطلبية المحوّلة تفضل في القايمة** (٢٥ ديسمبر ٢٠٢٦، P0 من المراجعة: الطلبية بعد التحويل
     * اختفت من كل التبويبات — «الكل ٠ · تمت ٠» — والكتابة في `owrites-v1` فيها `status:"done"`
     * و`invoice_id` صح).
     *
     * الفلتر اللي كان هنا (vc286) كان بيشيلها من القايمة كلها عشان ما تتعدّش «مستنية». في الوضع
     * المحلي مفيش صف سيرفر ليها: الطابور **هو** مكان الطلبية الوحيد، فشيلها من هنا = شيلها من
     * البرنامج. اللي بيتشال بقى هو عدّاد «لسه ما اتبعتتش» بس (في `orders.tsx`)، والصف بيفضل
     * معروض بحالته `done` ورقم فاتورته.
     */
    .map((w) => {
      const args = (w as Extract<QueuedWrite, { op: "order" }>).args;
      return {
        id: args.id ?? w.clientId,
        number: null,
        customer_id: args.payload.customer_id,
        customer_name: args.payload.customer_name,
        customer_phone: args.payload.customer_phone,
        items: args.payload.items,
        delivery_date: args.payload.delivery_date,
        status: (args.payload.status ?? "open") as Order["status"],
        notes: args.payload.notes,
        invoice_id: (args.payload as { invoice_id?: string | null }).invoice_id ?? null,
        created_at: new Date(w.createdAt).toISOString(),
      };
    });
}

/**
 * **الطلبية اللي لسه في الطابور بتتعلم «تمت» على الجهاز** (٢٤ ديسمبر ٢٠٢٦).
 *
 * `markOrderInvoiced` في `data.ts` بتعمل `update` على السيرفر — والطلبية اللي لسه في `owrites-v1`
 * مالهاش صف هناك، فالتحديث بيرجع من غير خطأ وبمن غير أثر: الطلبية تفضل «مفتوحة» في القايمة، ومينا
 * يعمل منها فاتورة تانية، ورقم يتضاعف. الكتابة في الطابور هي المصدر في الوضع المحلي، فبتتحدّث هي كمان.
 */
export function markQueuedOrderInvoiced(userId: string, orderId: string, invoiceId: string): boolean {
  if (!userId || !orderId) return false;
  const rows = readWrites(userId);
  let hit = false;
  const next = rows.map((w) => {
    if (w.op !== "order") return w;
    const args = w.args as { id?: string; payload: Record<string, unknown> };
    if ((args.id ?? w.clientId) !== orderId) return w;
    hit = true;
    return { ...w, args: { ...args, payload: { ...args.payload, status: "done", invoice_id: invoiceId } } } as unknown as QueuedWrite;
  });
  if (hit) writeQueuedRows(userId, next);
  return hit;
}

/** نفس الحكاية لعرض السعر: `invoice_id` بيتكتب في الكتابة اللي في الطابور كمان. */
export function markQueuedQuotationInvoiced(userId: string, quotationId: string, invoiceId: string): boolean {
  if (!userId || !quotationId) return false;
  const rows = readWrites(userId);
  let hit = false;
  const next = rows.map((w) => {
    if (w.op !== "quotation") return w;
    const args = w.args as Record<string, unknown>;
    const id = (args["id"] as string | undefined) ?? w.clientId;
    if (id !== quotationId) return w;
    hit = true;
    return { ...w, args: { ...args, invoice_id: invoiceId } } as unknown as QueuedWrite;
  });
  if (hit) writeQueuedRows(userId, next);
  return hit;
}

/** Drops an order that never reached the server: there is nothing on the server to delete. */
export function dropPendingOrder(userId: string, id: string): boolean {
  const w = readWrites(userId).find((x) => {
    if (x.op !== "order") return false;
    const args = (x as Extract<QueuedWrite, { op: "order" }>).args;
    return x.clientId === id || args.id === id;
  });
  return w ? dropWrite(userId, w.qid, "user-delete") : false;
}

export function usePendingOrders(): Order[] {
  const writes = usePendingWrites();
  return useMemo(() => pendingAsOrders(writes), [writes]);
}

/** Every order, including the ones still on the device. */
/**
 * Every order on screen: the ones taken on the device first, then the server's, minus the ones
 * deleted here, with the cancels that are still on their way already applied.
 */
export function mergeOrders(server: Order[], pending: Order[], writes: QueuedWrite[]): Order[] {
  const deleted = pendingDeletedIds(writes, "order_delete");
  const canceled = new Set(
    writes.filter((w): w is Extract<QueuedWrite, { op: "order_cancel" }> => w.op === "order_cancel").map((w) => w.args.id),
  );
  const mark = (o: Order): Order => (canceled.has(o.id) && o.status !== "canceled" ? { ...o, status: "canceled" } : o);
  const fresh = applyDeletes(pending, deleted).map(mark);
  const rows = applyDeletes(server, deleted).map(mark);
  return fresh.length ? [...fresh, ...rows] : rows;
}

/**
 * **صفوف شاشة الطلبيات** — نفس التركيبة اللي الشاشة بتستخدمها، نقيّة عشان تتختبر كمسار كامل:
 * دمج الطابور الأول، وبعده تلبيس «الطلبية بقت فاتورة».
 */
export function ordersForScreen(
  data: Order[] | undefined,
  pending: Order[],
  writes: QueuedWrite[],
  uid: string | null,
): Order[] {
  const merged = mergeOrders(data ?? [], pending, writes);
  // `mergeOrders` بتحط صفوف الطابور الأول ومش بتنزّل التكرار: نفس الطلبية تطلع مرتين (صف طابور
  // مفتوح + صف قايمة). الشاشة لازم تشوف صف واحد لكل طلبية — الأول (الطابور) هو الأحدث.
  const seen = new Set<string>();
  const deduped = merged.filter((o) => {
    const id = String(o.id ?? "");
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return applyOrderDone(deduped, uid);
}

export function useOrdersWithPending(): Order[] {
  const { data } = useSuspenseQuery(ordersQuery());
  const pending = usePendingOrders();
  const writes = usePendingWrites();
  /**
   * **الخريطة بتتلبّس بعد الدمج، مش قبله** (٢٥ ديسمبر ٢٠٢٦، vc285).
   *
   * `mergeOrders` بيدي صف الطابور أولوية على صف القايمة — والطلبية اللي لسه ما اتبعتتش صفها في
   * الطابور بحالة «مفتوحة»، فكان بيرجّع الحالة القديمة ويمسح تعليم «تمت» اللي جاي من `ordersQuery`.
   * الشاشة كانت بتقرا من هنا، فمكانتش بتشوف الخريطة أبدًا.
   */
  return useMemo(() => ordersForScreen(data, pending, writes, storedUserId() ?? null), [data, pending, writes]);
}

/**
 * The team on screen: a member removed here is gone at once, a role changed here reads changed, and
 * a company renamed here shows its new name — all before the server has heard any of it.
 */
export function applyTeamPending<
  T extends { members: Array<{ user_id: string; role: string }>; company: { id: string; name: string } | null },
>(team: T, writes: QueuedWrite[]): T {
  if (writes.length === 0) return team;
  const removed = new Set<string>();
  const roles = new Map<string, string>();
  let name: string | null = null;
  let companyId: string | null = null;
  for (const w of writes) {
    if (w.op === "member_remove") removed.add(w.args.userId);
    else if (w.op === "member_role") roles.set(w.args.userId, w.args.role);
    else if (w.op === "company_name") {
      name = w.args.name;
      companyId = w.args.companyId;
    }
  }
  if (!removed.size && !roles.size && name === null) return team;
  const members = team.members
    .filter((m) => !removed.has(m.user_id))
    .map((m) => (roles.has(m.user_id) ? { ...m, role: roles.get(m.user_id) as typeof m.role } : m));
  const company =
    team.company && name !== null && team.company.id === companyId ? { ...team.company, name } : team.company;
  return { ...team, members, company };
}

/** Quotations on the screen, minus the ones deleted on the device in this same tap. */
/**
 * **عرض السعر اللي على الجهاز لازم يبان في قايمته** (٢٣ ديسمبر ٢٠٢٦): الحفظ بيكتب `op: "quotation"`
 * في طابور الجهاز، والقايمة كانت بتقرا الجدول بس — فالبانر يقول «اتحفظ» والقايمة تقول «مفيش عروض
 * أسعار». نفس علاج الطلبيات: اللي في الطابور بيتقدّم على اللي جاي من السيرفر.
 */
export function pendingAsQuotations(writes: QueuedWrite[]): Quotation[] {
  return writes
    .filter((w) => w.op === "quotation")
    .map((w) => {
      const args = (w as Extract<QueuedWrite, { op: "quotation" }>).args;
      const row = args as unknown as Record<string, unknown>;
      return {
        ...(row as object),
        id: (row["id"] as string | undefined) ?? w.clientId,
        created_at: new Date(w.createdAt).toISOString(),
      } as unknown as Quotation;
    });
}

export function useQuotationsWithPending(): Quotation[] {
  const { data } = useSuspenseQuery(quotationsQuery());
  const writes = usePendingWrites();
  return useMemo(() => {
    const pending = pendingAsQuotations(writes);
    const rows = applyDeletes(data, pendingDeletedIds(writes, "quotation_delete"));
    if (pending.length === 0) return rows;
    const byId = new Map<string, Quotation>();
    for (const r of rows) if (r?.id) byId.set(r.id, r);
    for (const r of pending) if (r?.id) byId.set(r.id, r);
    return [...byId.values()].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  }, [data, writes]);
}

export function usePendingWarehouses(): Warehouse[] {
  const writes = usePendingWrites();
  return useMemo(() => pendingAsWarehouses(writes), [writes]);
}

/** Every warehouse, including the ones still on the device. */
export function useWarehousesWithPending(): Warehouse[] {
  const { data } = useSuspenseQuery(warehousesQuery());
  const pending = usePendingWarehouses();
  const writes = usePendingWrites();
  return useMemo(() => {
    // A warehouse deleted here leaves the list in the same tap, pickers included.
    const deleted = pendingDeletedIds(writes, "warehouse_delete");
    const fresh = applyDeletes(pending, deleted);
    const rows = applyDeletes(data, deleted);
    return fresh.length ? [...fresh, ...rows] : rows;
  }, [data, pending, writes]);
}

/** Counted quantities from approved stocktakes that have not reached the server yet. */
export function usePendingStockCounts(): Map<string, number> {
  const writes = usePendingWrites();
  /**
   * **آخر جرد بالوقت، مش آخر واحد في القايمة** (٣٠ ديسمبر ٢٠٢٦): الدالة دي كانت بتعمل حلقة بنفسها
   * وتاخد الأخير في ترتيب القايمة، و`pendingCountQuantities` (اللي أرقام المخازن والفرع بتقرا بيها)
   * بتاخد الأحدث بـ`createdAt` — والطابور ممكن يوصل بترتيب مختلف (دفعات، إعادة تحميل). يعني نفس
   * الصنف: الشاشة تعرض جردة قديمة والمخزن يعرض الجديدة. القاعدة اللي اتصلحت في ٢٧ ديسمبر
   * (`stock-count-once.test.ts`) ما كانتش وصلت للشاشة؛ بقت بتقرا من نفس الدالة.
   */
  return useMemo(() => pendingCountQuantities(writes), [writes]);
}

/** Every voucher, including the ones still on the device. What the vouchers screen and the accounts read. */
export function usePaymentsWithPending(): Payment[] {
  const { data } = useSuspenseQuery(paymentsQuery());
  const writes = usePendingWrites();
  const queue = usePendingQueue();
  /**
   * **السند اللي اتكتب على الجهاز سند** (٢٤ ديسمبر ٢٠٢٦، ٣٤٥): سند الصرف اللي بيتكتب جوه مرتجع
   * كاش (أو تحصيل أوفلاين) بيتحفظ في سندات الجهاز، وما كانش داخل في القايمة اللي التقارير
   * بتقرا منها — فـ«إجمالي المحصّل» يفضل ٣٠ بعد ما ١٥ رجعت للعميل. القاعدة: كل سند على الجهاز
   * داخل، بمعرّفه، مرة واحدة.
   */
  const local = useLocalPendingPayments();
  return useMemo(() => {
    const rows = applyQueuedPaymentWrites(data, writes);
    // الدفعة الزيادة القديمة سند على الحساب كمان، زي ما هيتبعت بالظبط.
    const extra = pendingExtraPayments(queue);
    const seen = new Set(rows.map((p) => p.id));
    const more = [...extra, ...local].filter((p) => p?.id && !seen.has(p.id));
    return more.length ? [...rows, ...more] : rows;
  }, [data, writes, queue, local]);
}

/**
 * **نفس السندات من غير تعليق الرسم** (٢٩ ديسمبر ٢٠٢٦): شاشة الأطراف بتحتاج السندات لترتيب «الأحدث»
 * بس، وبقت بتاخد الترتيب من القاعدة (`localDbPartyLastAtQuery`). النسخة دي بتقرا القايمة لما
 * `enabled` تتحل، فالشاشة ما بتدفعش تمن ٣٩٢٤ سند في الرام وهم مش مستخدمين.
 */
export function usePaymentsWithPendingLoose(opts: { enabled?: boolean } = {}): Payment[] {
  const { data } = useQuery({ ...paymentsQuery(), placeholderData: EMPTY_PAYMENTS, enabled: opts.enabled !== false });
  const writes = usePendingWrites();
  const queue = usePendingQueue();
  const local = useLocalPendingPayments();
  return useMemo(() => {
    if (opts.enabled === false) return EMPTY_PAYMENTS as Payment[];
    const rows = applyQueuedPaymentWrites(data ?? EMPTY_PAYMENTS, writes);
    const extra = pendingExtraPayments(queue);
    const seen = new Set(rows.map((p) => p.id));
    const more = [...extra, ...local].filter((p) => p?.id && !seen.has(p.id));
    return more.length ? [...rows, ...more] : rows;
  }, [data, writes, queue, local, opts.enabled]);
}

/** Every expense, including the ones still on the device. */
export function useExpensesWithPending(): Expense[] {
  const { data } = useSuspenseQuery(expensesQuery());
  const writes = usePendingWrites();
  return useMemo(() => applyQueuedExpenseWrites(data, writes), [data, writes]);
}

/**
 * Every party's balance, computed on the device from the documents it holds, plus the effect of what
 * is still queued here.
 *
 * The server's stored rows are read for one purpose only: to say where they disagree with the
 * documents. A stale server row used to be the number the list showed while the statement computed
 * its own, so the same party read 2,326 in one screen and 1 in the other. The documents are the
 * truth on both screens now.
 */
export type PartyBalanceView = PartyBalances & {
  disagreements: BalanceDisagreement[];
  /** How many documents the device holds fewer than the server (0 when it is up to date). */
  missingDocs: number;
  /**
   * من فين الرقم: خريطة قاعدة الجهاز، ولا حساب المستندات (٢٨ ديسمبر ٢٠٢٦). الشاشات بتسجّله في
   * `numbers-trace-v1` عشان «نفس المصدر» تبقى مقاسة مش موعود بيها.
   */
  source: "db" | "documents";
};

export interface PartyBalanceSources {
  server: PartyBalancesRows;
  serverInvoices: Invoice[];
  serverPayments: Payment[];
  customers: Party[];
  suppliers: Party[];
  counts: DocCounts | null;
  queue: QueuedInvoice[];
  writes: QueuedWrite[];
  /** سندات اتكتبت على الجهاز ولسه ما اترفعتش — بتتحسب زي اللي في الطابور، وبتتدبل معاه بالـid. */
  localPayments?: Payment[];
  /**
   * **أرصدة قاعدة الجهاز** (٢٧ ديسمبر ٢٠٢٦): لو موجودة والطابور فاضي، هي الخريطة — نفس رقم
   * `deviceBalancesFor` بالقرش (بوّابة `local-db-session` بتمنع أي فرق)، بس من غير تحميل الفواتير.
   */
  dbBalances?: Map<string, number> | null;
  /**
   * **الرصيد الافتتاحي من مخزنه على الجهاز** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc249).
   *
   * الافتتاحي بيتحفظ في `pending-opening` وقت إدخاله، وصف الطرف على الجهاز ممكن يبقى صفر (اتكتب
   * زمان، أو اتولد من الطابور). الكشف بياخده من `openingForPaper(صف، المخزن)` — والقايمة
   * والتحصيلات والكشف المجمّع ما كانوش بياخدوه، فبقوا أقل من الكشف بالافتتاحي بالظبط.
   */
  openings?: Map<string, number>;
}

/**
 * آخر مرة اتحسبت فيها أرصدة المستندات، وعلى أي مصفوفات.
 *
 * `devicePartyBalances` بيمشي على كل فاتورة وكل سند. على بيانات مينا (٩٣٠٠ فاتورة + ٣٣٠٠ سند) ده
 * شغل ثقيل على الـmain thread، وكان بيتعاد **مع أي تغيير في الطابور** لأن الـmemo في الشاشة متعلق
 * بالطابور كمان — يعني حفظ فاتورة أو رفض واحدة كان بيعيد حساب أرصدة كل العملاء في كل شاشة مفتوحة.
 * ده هو التجميد اللي مينا شكا منه (١٧ ديسمبر).
 *
 * react-query بيعمل structural sharing: نفس البيانات ⇒ نفس المصفوفة بالمرجع. فالمرجع بيكفي كمفتاح،
 * وأي تغيير حقيقي في المستندات بيجيب مرجع جديد فيتعاد الحساب.
 */
let deviceBaseCache: {
  customers: unknown;
  suppliers: unknown;
  invoices: unknown;
  payments: unknown;
  map: Map<string, number>;
} | null = null;

/** عدد مرات بناء أرصدة المستندات — للاختبارات، عشان نتأكد إن الشغل الثقيل ما بيتعادش. */
export function deviceBaseBuilds(): number {
  return deviceBaseBuildsCount;
}
let deviceBaseBuildsCount = 0;

function deviceBase(
  customers: Party[],
  suppliers: Party[],
  serverInvoices: Invoice[],
  serverPayments: Payment[],
  openings?: Map<string, number>,
  invoicePartyOf?: Map<string, { id: string; side: "customer" | "supplier" }>,
): Map<string, number> {
  const hit =
    deviceBaseCache &&
    deviceBaseCache.customers === customers &&
    deviceBaseCache.suppliers === suppliers &&
    deviceBaseCache.invoices === serverInvoices &&
    deviceBaseCache.payments === serverPayments;
  // نسخة: الطبقة اللي فوق بتعدّل الماب، والأساس لازم يفضل نضيف للنداء اللي بعده.
  if (hit) return new Map(deviceBaseCache!.map);
  // الافتتاحي من مخزنه لو موجود: نفس القاعدة اللي الكشف بيطبع بيها (`openingForPaper`).
  const withOpening = (rows: Party[]): Party[] =>
    openings && openings.size > 0
      ? rows.map((p) => ({ ...p, opening_balance: openingForPaper(p.opening_balance, openings.get(String(p.id ?? ""))) }))
      : rows;
  /**
   * **ده حساب سيرفر، مش مصدر عرض في الوضع المحلي** (٢٧ ديسمبر ٢٠٢٦): الرصيد اللي الشاشات بتعرضه
   * بييجي من `balancesOfParties()` في `read-all.ts` بس. السطر ده بيحسب على قوايم جاية من السيرفر
   * لمقارنة النسخة، ومين ما يقرا الملف بعد كده ما ياخدهوش مصدر رقم.
   */
  /**
   * **نفس مفاتيح الطرف اللي الكشف بيقرا بيها** (٢٩ ديسمبر ٢٠٢٦، مينا: «سند قبض ام فرج» — القايمة
   * ١٬٢٥٥٫٥ والكشف ٥٩٥٫٥، والفرق ٦٦٠ = سند قبض واحد).
   *
   * الكشف بيمرّر كل مستند على `canonicalPartyMap` (معرّف الطرف الأساسي + بدائله `clientId`/`qid`)،
   * والقايمة كانت بتضيف `party_id` بالحرف — فسند مربوط بمعرّف بديل بيتحسب في الكشف ويغيب عن القايمة.
   * الخريطة بقت تمرّ على نفس التوحيد، والرقم واحد من المصدر.
   */
  const canonical = canonicalPartyMap([...withOpening(customers), ...withOpening(suppliers)] as never);
  const relink = <T extends { party_id?: string | null }>(rows: T[]): T[] =>
    rows.map((r) => {
      const to = r.party_id ? canonical.get(String(r.party_id)) : undefined;
      return to && to !== r.party_id ? ({ ...r, party_id: to } as T) : r;
    });
  const map = devicePartyBalances({
    customers: withOpening(customers),
    suppliers: withOpening(suppliers),
    invoices: relink(serverInvoices),
    payments: relink(serverPayments),
    ...(invoicePartyOf ? { invoicePartyOf } : {}),
  });
  deviceBaseBuildsCount += 1;
  deviceBaseCache = { customers, suppliers, invoices: serverInvoices, payments: serverPayments, map: new Map(map) };
  return map;
}

/**
 * فهرس `id → صف` لقايمة الفواتير/السندات — محفوظ بمفتاح القايمة نفسها.
 *
 * `partyBalanceMapOf` بيتنادى مع كل حدث في الطابور (كل دورة مزامنة)، وكان بيبني خريطة من ٣٨ ألف
 * فاتورة في كل نداء لمجرد إنه يقرأ منها اللي اتعدّل (غالبًا واحد أو اتنين). الفهرس ثابت ما دامت
 * القايمة ما اتغيّرتش، فبنبنيه مرة ونقرأ منه بعدها. (٢٠ ديسمبر ٢٠٢٦)
 */
const invoiceIndexCache = new WeakMap<Invoice[], Map<string, Invoice>>();
const paymentIndexCache = new WeakMap<Payment[], Map<string, Payment>>();
function invoiceIndex(rows: Invoice[] | undefined | null): Map<string, Invoice> {
  if (!Array.isArray(rows)) return new Map();
  const hit = invoiceIndexCache.get(rows);
  if (hit) return hit;
  const map = new Map(rows.map((i) => [i.id, i] as const));
  invoiceIndexCache.set(rows, map);
  return map;
}
function paymentIndex(rows: Payment[] | undefined | null): Map<string, Payment> {
  if (!Array.isArray(rows)) return new Map();
  const hit = paymentIndexCache.get(rows);
  if (hit) return hit;
  const map = new Map(rows.map((p) => [p.id, p] as const));
  paymentIndexCache.set(rows, map);
  return map;
}

/** The balance map built from the rows the device holds, with the queue's own moves on top. */
function beforeCutoverDocs(docs: Invoice[], cutover: number | null): Invoice[] {
  if (cutover === null) return [];
  return docs.filter((inv) => beforeCutover(inv?.created_at, cutover));
}

/**
 * **سجل مصدر رقم الكارت** (٢٨ ديسمبر ٢٠٢٦، الوالد: «ما تثقش في سجل مش مكتوب من نفس الدالة اللي
 * بترسم الرقم»). `balance-source-v1` بيتكتب من `balancesOfParties` (مسار الكشف)، والكارت بيمشي على
 * `partyBalanceMapOf` — مسارين. السجل ده بيتكتب من **نفس الدالة اللي بتبني خريطة الكارت**، فبقى
 * يقول الحقيقة: الرقم جاي من القاعدة ولا من المستندات، وكام مفتاح ناقص.
 */
function noteBalanceMapSource(
  input: PartyBalanceSources,
  source: "db" | "documents",
  /**
   * ٣١ ديسمبر ٢٠٢٦: `disagreed` اتضاف للعدّاد مع الباتش (بند ٤٧٨) — عدد الطرف اللي الخريطة
   * المحفوظة بتخالف المحسوب عليهم بالقرش. تشخيص بس، ما بيدخلش الحساب.
   */
  counts: { dbKeys: number; partyKeys: number; uncovered: number; disagreed: number },
): void {
  try {
    if (typeof localStorage === "undefined") return;
    const uid = String((input as { userId?: string }).userId ?? storedUserId() ?? "");
    if (!uid) return;
    localStorage.setItem(`balance-map-v1:${uid}`, JSON.stringify({ at: Date.now(), source, ...counts }));
  } catch {
    /* عدّاد تشخيص، مش جزء من الحساب */
  }
}

export function partyBalanceMapOf(input: PartyBalanceSources): PartyBalanceView {
  const { server, serverInvoices, serverPayments, customers, suppliers, counts, queue, writes } = input;
  /**
   * **القاعدة المحسوبة أول** (٢٧ ديسمبر ٢٠٢٦): لو `localDbBalances` رجّعت خريطة (قاعدة معتمدة بتطابق
   * كل طرف بالقرش، والطابور فاضي)، الخريطة هي هي — من غير ما نعدّي على ١٠٬٨٠٥ فاتورة في الرام.
   * الشرط `queue/writes` فاضي مقصود: صف الطابور لسه مش في القاعدة، فلازم يتغطى بالحساب العادي.
   */
  const db = input.dbBalances;
  /**
   * **القاعدة ما تغطيش كل طرف ⇒ مش مصدر الرقم** (٢٨ ديسمبر ٢٠٢٦، الكارت بيقول ٥٠٠ والكشف ٢٬٣٦٠٫٠٢).
   *
   * الخريطة الجاية من القاعدة مفاتيحها `customer:<id>` مبنية **وقت بناء القاعدة**. لو صف الطرف
   * اتغيّر معرّفه أو اندمج بعد كده (استرجاع/دمج أسماء)، مفتاح المستندات في القاعدة يفضل على المعرّف
   * القديم، والكارت بيدوّر على `customer:<المعرّف اللي في القايمة>` فما يلاقيش صف ⇒ `displayedBalance`
   * بيرجّع **الافتتاحي بس**. وده بالحرف اللي شفناه: محمود فؤاد ٥٠٠ (افتتاحي) · احمد فريد ٠ · شنودة
   * ادور ٠ — كلهم افتتاحي بلا مستندات.
   *
   * الشرط: كل صف طرف في القايمة لازم يكون له مفتاح في خريطة القاعدة. أي طرف ناقص ⇒ القاعدة مش
   * كاملة للحظة دي، والحساب من المستندات (نفس دالة الكشف) لحد ما تُبنى تاني.
   */
  const partyKeys = (input.customers ?? []).length + (input.suppliers ?? []).length;
  const uncovered = db
    ? [...(input.customers ?? []), ...(input.suppliers ?? [])].filter((p) => {
        const id = String((p as { id?: string }).id ?? "");
        if (!id) return false;
        return !db.has(`customer:${id}`) && !db.has(`supplier:${id}`);
      }).length
    : 0;
  // العدّاد بيتكتب مرة واحدة في آخر الدالة، بعد ما نعرف الخريطة طابقت المحسوب ولا لأ.
  /**
   * **خريطة القاعدة مش مصدر الرقم في الوضع المحلي** (٢٩ ديسمبر ٢٠٢٦، عيب مينا: القايمة بتعرض
   * إجمالي المدفوع بدل الرصيد — شنودة ادور ١٥٦٬٤٠٣ ومدفوعاتها ١٥٦٬٤٠٣ والرصيد ٠).
   *
   * خريطة `localDbBalances` بتتبني وقت بناء القاعدة؛ في الوضع المحلي مفيش سيرفر يحدّثها، فبتفضل
   * على صورة قديمة (قبل ما السندات تتسجّل) ⇒ القايمة تقرا فواتير بلا مدفوعات. الكشف بيقرا
   * المستندات فبيطلع صح — ومن هنا رقمين لنفس العميل.
   *
   * القاعدة: في الوضع المحلي الحساب من المستندات دايمًا (نفس دالة الكشف). وضع السيرفر زي ما هو.
   */
  /**
   * **خريطة القاعدة احتياطي أخير، مش مصدر الرقم** (٢٩ ديسمبر ٢٠٢٦، عيب القرعاني على ٤٤١).
   *
   * المقاس على جهازه: الكشف قال ٢٬٨٤٦ وشاشة الفاتورة قالت ٢٬٤٢٥ — الفرق ٤٢١ = سند قبض S-16315
   * (`invoice_id = null`). الكشف بيحسب من المستندات، والشاشة كانت بتقرا خريطة `localDbBalances` —
   * وهي **صورة وقت بناء القاعدة**، مالهاش سيرفر يحدّثها في الوضع المحلي، فالسند اللي بعد البناء
   * بيغيب. الشرط القديم كان `!isLocalOnly()`، وفعّل الخريطة على جهازه لأنه مش في وضع «محلي» رسمي.
   *
   * القاعدة: **لو فيه مستندات على الجهاز، الرقم بيتحسب منها** (نفس دالة الكشف). الخريطة تبقى للحالة
   * الوحيدة اللي المستندات مش موجودة فيها أصلًا — وساعتها الشاشة بتقول إنها من نسخة قديمة.
   */
  /**
   * **خريطة القاعدة اختصار مش مصدر رقم** (٣١ ديسمبر ٢٠٢٦).
   *
   * كانت بتُستخدم قبل الحساب لما مفيش مستندات محمّلة — وده بيخلّي «المستندات لسه ما نزلتش» و«مفيش
   * مستندات» نفس الحالة: القايمة بتعرض صورة قاعدة ممكن تكون قديمة، والكشف بيحسب من المستندات،
   * فرقمين لنفس الطرف. ومكان تالت أسوأ: صف طرف اتغيّر معرّفه تحت الخريطة ⇒ الكارت يقول الافتتاحي
   * بس (محمود فؤاد ٥٠٠ · احمد فريد ٠ · شنودة ادور ٠).
   *
   * القاعدة دلوقتي: **الرقم دايماً من المستندات** (نفس دالة الكشف). الخريطة بتُستخدم كاختصار بس
   * لما تطابق المحسوب بالقرش لكل طرف؛ أي فرق ⇒ المحسوب هو الرقم، والفرق يتسجّل في عدّاد التشخيص
   * عندنا وما يتعرضش لمينا. مقاس على بياناته: الحساب كله ٨٫٤ مللي (٢١٥ طرف · ١٠٬٨٣٢ فاتورة ·
   * ٣٬٩٢٤ سند)، فمفيش داعي نقدّم صورة مخزّنة على رقم محسوب.
   */

  /**
   * **الافتتاحي من طابور الأطراف كمان** (٢٤ ديسمبر ٢٠٢٦، vc260): صف الطرف على الجهاز ممكن يكون
   * بصفر والافتتاحي لسه في عملية `op:"party"` في الطابور. `readAll` بياخده من هناك، والخريطة كانت
   * بتاخده من مخزن `pending-opening` بس (فاضي على أجهزة كتير) ⇒ القايمة تقول ٠ والكشف ٤٠٠.
   */
  const openingsFromWrites = new Map<string, number>();
  for (const w of writes ?? []) {
    if (w?.op !== "party" || !w.args) continue;
    const a = w.args as { id?: string | null; payload?: { opening_balance?: unknown } };
    const value = Number(a.payload?.opening_balance);
    if (!Number.isFinite(value)) continue;
    const id = String(a.id ?? (w as { clientId?: string }).clientId ?? "");
    if (id) openingsFromWrites.set(id, value);
  }
  const openings = new Map<string, number>([...(input.openings ?? new Map()), ...openingsFromWrites]);
  /**
   * **مين صاحب الفاتورة** (٣٠ ديسمبر ٢٠٢٦): السند اللي `party_id` بتاعه فاضي بيخص طرف فاتورته —
   * نفس قاعدة الكشف (`belongsHere`). بتتبني مرة وتتمرّر للمسارين: سندات السيرفر والسندات المحلية.
   */
  const canonicalParties = canonicalPartyMap([...(customers ?? []), ...(suppliers ?? [])] as never);
  const invoiceOwner = new Map<string, { id: string; side: "customer" | "supplier" }>();
  const supplierIds = new Set((suppliers ?? []).map((p) => String((p as { id?: string }).id ?? "")));
  for (const inv of (serverInvoices ?? []) as Invoice[]) {
    if (!inv?.id || !inv.party_id) continue;
    const id = canonicalParties.get(String(inv.party_id)) ?? String(inv.party_id);
    invoiceOwner.set(String(inv.id), { id, side: supplierIds.has(id) ? "supplier" : "customer" });
  }
  const device = deviceBase(customers, suppliers, serverInvoices, serverPayments, openings, invoiceOwner);
  /**
   * The number on screen is the device's own sum over the documents it holds — no server call in
   * the path that draws it. The server's rows are read for one thing only: to say where the two
   * disagree, which is the sign that the device is missing a document.
   */
  const map = device;
  // الشكل الغريب من السيرفر أو من النسخة المحفوظة بيتصفّى هنا، مش بيرمي: صف مش مفهوم بيتشال
  // والشاشة تفتح. قبل كده `server.rows` وهي مش موجودة كانت بتوقّع الشاشة كلها.
  const serverRows = normalizePartyBalancesRows(server);
  const disagreements = balanceDisagreements(map, serverRows.rows);
  const missingDocs = missingDocumentCount(counts, serverInvoices?.length ?? 0, serverPayments?.length ?? 0);
  /**
   * **معرّف الطرف بيتوحّد قبل ما يتحسب** (٢٩ ديسمبر ٢٠٢٦): نفس قاعدة الكشف (`canonicalPartyMap`).
   * سند أو فاتورة بمعرّف بديل (`clientId`/`qid`) كان بيتحسب على مفتاح مش موجود في القايمة، فالقايمة
   * تطبع رقم أقل من الكشف بالفرق ده بالظبط.
   */
  const add = (type: "customer" | "supplier", partyId: string | null | undefined, delta: number) => {
    if (!partyId || !delta) return;
    const resolved = canonicalParties.get(String(partyId)) ?? String(partyId);
    const key = `${type}:${resolved}`;
    map.set(key, (map.get(key) ?? 0) + delta);
  };
  const bump = (inv: Pick<Invoice, "invoice_type" | "total" | "paid_amount">, partyId: string | null | undefined, sign: 1 | -1) => {
    const e = invoiceEffect(inv);
    if (e) add(e.side, partyId, sign * e.amount);
  };
  /**
   * **المستند الواحد بيتحسب مرة واحدة** (٢٤ ديسمبر ٢٠٢٦، ٣١٤).
   *
   * الفاتورة اللي بتتحفظ على الجهاز بتتكتب في الميرور **وفي الطابور**. الخريطة كانت بتجمع الاتنين:
   * عميل عنده فاتورة آجل واحدة ٣٠ كان بيبان عليه **٦٠** في قايمة العملاء و٣٠ في كشف الحساب.
   * القاعدة: صف الطابور بيتحسب بس لو مفيش مستند بنفس المعرّف أو نفس الرقم في القايمة.
   */
  const alreadyCounted = new Set<string>();
  const numberKey = (n: unknown) => {
    const tail = numberTail((n ?? null) as string | null);
    return tail === null ? null : `#${tail}`;
  };
  /**
   * صف الجهاز اللي بيحمل نفس مفتاح الحفظ — بنحتاجه عشان نعرف مين فيهم اللي شايل الطرف.
   * (٢٥ ديسمبر ٢٠٢٦: فاتورة شراء آجل ٢٠٠ اختفت من رصيد المورد بعد توحيد الصفين بمفتاح الحفظ —
   * صف الجهاز كان من غير `party_id`، فبقى الصف اللي بيتحسب وما بيمسّش أي طرف.)
   */
  const deviceByClientId = new Map<string, Invoice>();
  for (const inv of (serverInvoices ?? []) as Invoice[]) {
    if (!inv) continue;
    if (inv.id) alreadyCounted.add(`id:${inv.id}`);
    /**
     * **رقم المستند كمان** (٢٧ ديسمبر ٢٠٢٦): اللي تحت بيسأل `alreadyCounted.has("#رقم")`، والمجموعة
     * دي كانت بتتعبّى بالمعرّفات بس — فمستند على الجهاز بمعرّف، وفي الطابور بمعرّف محلي، وبنفس الرقم،
     * كان بيتحسب **مرتين** (٣٠ ⇒ ٦٠) في القايمة، والكشف يقول ٣٠. الحارس `one-balance-device` بيمسك
     * الحالة دي بالاسم. الرقم هو الهوية اللي الكشف والبرنامج القديم بيمشوا عليها.
     */
    const tail = numberKey(inv.number);
    if (tail) alreadyCounted.add(tail);
    /**
     * **مفتاح الحفظ كمان** (٢٥ ديسمبر ٢٠٢٦، قياس: رصيد عميل ٨٠٠ بقى ١٫٨٠٠ بعد إضافة مورد،
     * والفرق ١٫٠٠٠ = فاتورته بالظبط).
     *
     * الفاتورة اللي بتتحفظ على الجهاز بتتكتب في القايمة بمعرّفها، وفي الطابور بمعرّف الحفظ
     * (`localId`). لو الاتنين اختلفوا، الفلتر بالـid والرقم ما بيمسكهمش — فالمستند الواحد
     * بيتحسب مرتين في الخريطة، والكشف (اللي بيحسب بطريقة تانية) يفضل صح. المفتاح ده هو اللي
     * بيوحّد الصفين.
     */
    const cid = (inv as { client_id?: string | null }).client_id;
    if (cid) {
      alreadyCounted.add(`id:${cid}`);
      deviceByClientId.set(cid, inv);
    }
  }
  // Invoices written on the device move the balance at once, not when the signal returns.
  for (const inv of pendingAsInvoices(queue)) {
    if (alreadyCounted.has(`id:${inv.id}`)) {
      /**
       * **الصف اللي شايل الطرف هو اللي بيتحسب** (٢٥ ديسمبر ٢٠٢٦): صف الجهاز ممكن يكون بلا
       * `party_id` (النسخة المحفوظة بتبني الصف من حقول بأسمائها، والطرف ممكن يتوه)، وساعتها
       * المستند بيتحسب على مفيش طرف — فرصيد المورد يطلع صفر والكشف ما يلاقيش حركة.
       * لو صف الجهاز بلا طرف وصف الطابور فيه طرف، بنحسب صف الطابور.
       */
      const deviceRow = deviceByClientId.get(String(inv.id));
      if (deviceRow && !deviceRow.party_id && inv.party_id) {
        bump(inv, inv.party_id, 1);
      }
      continue;
    }
    const nk = numberKey((inv as { number?: string | null }).number);
    if (nk && alreadyCounted.has(nk)) continue;
    bump(inv, inv.party_id, 1);
  }
  // مرتجع كاش على الجهاز: السيرفر بيكتب سند الصرف جوه نفس الحفظ، فالرصيد بيرجع زي ما كان.
  // السند ده مش موجود على الجهاز قبل المزامنة، فبيتضاف هنا — والطابور بس، عشان لما الفاتورة
  // توصل تخرج من الطابور والسند ياخد دوره من السيرفر: مفيش عدّ مزدوج ومفيش سند تاني على القاعدة.
  /**
   * **سطر المرتجع بيحمل الكاش جواه — مفيش سطر تاني** (٢٤ ديسمبر ٢٠٢٦، ٣٣٣).
   *
   * كان هنا سطر بيضيف/بيخصم `refund_cash` تاني، بحجة إن السيرفر بيكتب سند صرف للمرتجع الكاش. الحقيقة
   * إن `invoiceEffect` بتحسب المرتجع `-total + cash` بالفعل، والسند اللي السيرفر بيكتبه كان بيحرّك
   * الرصيد كمان — فالكاش بيتحسب مرتين. فاتورة ٣٠ مدفوعة ٣٠ ومرتجع ١٥ كاش: العميل بيننا وبينه صفر
   * (رجّع بضاعة بـ١٥ وخد ١٥)، والنظام كان بيطلع ١٥ علينا. القاعدة اللي مينا حسمها ٢٤ ديسمبر ٢٠٢٦:
   * مرتجع بكاش = الرصيد ينقص بقيمة المرتجع ومفيش رصيد دائن؛ مرتجع على الحساب = ينقص ولو تحت الصفر
   * يبقى دائن للعميل.
   */
  // An edit to an invoice already on the server moves it by the difference between the two states.
  const invoiceById = invoiceIndex(serverInvoices);
  for (const q of queue) {
    if (q.kind !== "update" || !q.invoiceId) continue;
    // The invoice as the server had it: from the list when the device holds it, otherwise the few
    // numbers the queue kept when the edit was made. Offline the list may not hold an old invoice
    // at all, and skipping the edit then left the balance untouched after a save that did happen.
    const known = invoiceById.get(q.invoiceId);
    const before = known ?? beforeEditOf(q, invoiceById);
    const after = asEditedInvoice((before ?? { id: q.invoiceId }) as Invoice, q);
    // الفاتورة اللي الأساس حاسبها بتتحرك بفرقها. اللي مش في الأساس مالهاش حاجة تتشال — كانت
    // بتتحسب بفرقها بس (١٥٠٠ ← ٣٠٠)، والتعديل اللي ما جاش له `before` ما كانش بيتحسب خالص.
    // (٢٠ ديسمبر ٢٠٢٦)
    if (known) bump(known, known.party_id, -1);
    bump(after, after.party_id, 1);
  }
  const paymentById = paymentIndex(serverPayments);
  for (const w of writes) {
    if (w.op === "invoice_delete") {
      const gone = invoiceById.get(w.args.id);
      if (gone) bump(gone, gone.party_id, -1);
    } else if (w.op === "payment_update") {
      const old = paymentById.get(w.args.id);
      if (!old) continue;
      const patch = w.args.patch as { amount?: number; direction?: PaymentDirection };
      const next = Number(patch.amount ?? old.amount) || 0;
      const side = old.party_type === "supplier" ? "supplier" : "customer";
      // The balance carries the voucher's signed effect, so a corrected direction moves it too:
      // the old effect comes out and the new one goes in.
      add(
        side,
        old.party_id,
        voucherEffect(old.party_type, patch.direction ?? old.direction, next) -
          voucherEffect(old.party_type, old.direction, old.amount),
      );
    } else if (w.op === "payment_delete") {
      const old = paymentById.get(w.args.id);
      if (old) add(old.party_type === "supplier" ? "supplier" : "customer", old.party_id, -voucherEffect(old.party_type, old.direction, old.amount));
    }
  }
  /**
   * A voucher written on the device lowers the balance the same way it will once it is sent.
   *
   * **مرة واحدة بس، وبين القايمتين كمان**: السند اللي اتحفظ أوفلاين بيتكتب في مرآة `payments`
   * (فيدخل في `serverPayments`) **وكمان** بيرجع من الطابور. الفلتر بالـid كان **جوه**
   * `pendingVouchers` بس، مش بينها وبين الأساس — فالسند كان بيتخصم مرتين: العميل اللي عليه ٥٬٠٠٠
   * وسند ١٬٠٠٠ كان يبان ٣٬٠٠٠ في القايمة و٤٬٠٠٠ في التحصيلات، على نفس الشاشة. والشيك اللي
   * اترجّع أوفلاين كان يفضل محسوب كأنه اتحصّل (١٨ ديسمبر ٢٠٢٦).
   */
  const serverIds = new Set((serverPayments ?? []).map((p) => p?.id).filter(Boolean) as string[]);
  const cancelled = new Set<string>();
  for (const w of writes) {
    if (!w?.args) continue;
    if (w.op !== "cheque_return" && w.op !== "cheque_delete") continue;
    const cheque = (w.args as { cheque?: { id?: string; payment_id?: string | null } }).cheque;
    if (!cheque?.id) continue;
    for (const c of writes) {
      if (!c || c.op !== "cheque_collect") continue;
      if ((c.args as { cheque?: { id?: string } }).cheque?.id === cheque.id) {
        cancelled.add((c.args as { paymentId?: string }).paymentId ?? "");
      }
    }
    if (cheque.payment_id) cancelled.add(cheque.payment_id);
  }
  cancelled.delete("");
  /**
   * **السند الواحد مرة واحدة** (٣٠ ديسمبر ٢٠٢٦): نسخة السند على الجهاز ونسخة الطابور/السيرفر بتيجوا
   * بمعرّفات مختلفة، والحارس كان بالـid ⇒ السند يتحسب مرتين. المفتاح: الرقم + المبلغ + اليوم،
   * وبيتغذّى من سندات السيرفر الأول كمان.
   */
  const voucherDocKey = (p: Payment): string | null => {
    const tail = numberTail((p as { number?: string | null }).number);
    if (tail === null) return null;
    const amount = Number((p as { amount?: unknown }).amount) || 0;
    const createdAt = (p as { created_at?: string | null }).created_at;
    const day = createdAt ? cairoDay(createdAt) : null;
    return `${tail}|${amount}|${day ?? ""}`;
  };
  const seenVoucherDoc = new Set<string>();
  for (const pay of (serverPayments ?? []) as Payment[]) {
    const key = pay ? voucherDocKey(pay) : null;
    if (key) seenVoucherDoc.add(key);
  }
  const pendingVouchers = [...(input.localPayments ?? []), ...pendingAsPayments(writes)];
  const seenVoucher = new Set<string>();
  for (const pay of pendingVouchers) {
    if (pay?.id) {
      if (seenVoucher.has(pay.id)) continue;
      seenVoucher.add(pay.id);
      // موجود على السيرفر أو ملغي = مش بيتحسب تاني.
      if (serverIds.has(pay.id) || cancelled.has(pay.id)) continue;
    }
    const docKey = voucherDocKey(pay);
    if (docKey) {
      if (seenVoucherDoc.has(docKey)) continue;
      seenVoucherDoc.add(docKey);
    }
    if (pay.party_id) {
      add(pay.party_type === "supplier" ? "supplier" : "customer", pay.party_id, voucherEffect(pay.party_type, pay.direction, pay.amount));
      continue;
    }
    const linked = pay.invoice_id ? invoiceOwner.get(String(pay.invoice_id)) : undefined;
    if (!linked) continue;
    add(linked.side, linked.id, voucherEffect(linked.side, pay.direction, pay.amount));
  }
  /**
   * الاختصار: الخريطة تطابق المحسوب بالقرش لكل طرف ⇒ نفس الأرقام، فبناخدها (نفس القيمة، مفاتيح
   * جاهزة). أي فرق أو طرف ناقص ⇒ المحسوب.
   */
  if (db && db.size > 0) {
    let disagreed = 0;
    for (const [key, value] of map) {
      const stored = db.get(key);
      if (stored !== undefined && Math.abs(stored - value) > 0.004) disagreed += 1;
    }
    noteBalanceMapSource(input, disagreed === 0 && uncovered === 0 ? "db" : "documents", {
      dbKeys: db.size,
      partyKeys,
      uncovered,
      disagreed,
    });
    if (disagreed === 0 && uncovered === 0) {
      return { map: new Map(db), withOpening: true, disagreements, missingDocs, source: "db" as const };
    }
  }
  // The map carries the opening balance itself, so nothing may add it a second time.
  return { map, withOpening: true, disagreements, missingDocs, source: "documents" as const };
}

/**
 * السندات اللي على الجهاز ولسه ما اترفعتش (أو السيرفر رفضها): بتتقري من نسخة الجهاز مباشرة،
 * فوجودها في القايمة والرصيد مش معتمد على أي رد سيرفر.
 */
export function useLocalPendingPayments(): Payment[] {
  const [rows, setRows] = useState<Payment[]>([]);
  // القايمة اللي في الذاكرة: السند اللي فيها محسوب من السيرفر، واللي مش فيها بيتحسب من نسخة الجهاز.
  const { data: listedPayments } = useQuery({ ...paymentsQuery(), enabled: false });
  useEffect(() => {
    let alive = true;
    const read = () => {
      void (async () => {
        const uid = await currentUserId();
        if (!uid) return;
        const copy = await readOfflineEntry<Payment[]>("payments", uid).catch(() => undefined);
        const sync = readPaymentSync(uid);
        const listed = new Set((listedPayments ?? []).map((p) => p?.id).filter(Boolean) as string[]);
        const rowsOut = voucherRowsNotInList(copy, sync, listed);
        if (alive) setRows(rowsOut);
      })();
    };
    read();
    if (typeof window === "undefined") return undefined;
    window.addEventListener("payments-local-change", read);
    /**
     * حدث الطابور ما يعيدش قراءة نسخة السندات كلها.
     *
     * `oqueue-change` بيطلع مع كل دورة مزامنة (وأكتر لما مستند يرجع يترفض)، وكان كل حدث بيعمل
     * JSON parse لنسخة كل السندات — ٣٨٧٥ سند عند مينا — عشان يعرف السندات اللي لسه ما اترفعتش.
     * الحاجة اللي بتغيّر القايمة دي هي حفظ سند أو إرساله، والاتنين بيمروا على `payments-local-change`
     * اللي لسه فوري. الحدث هنا بقى مؤجل ٨٠٠ مللي (مرة واحدة)، فالرصيد ما يتأخرش أكتر من كده.
     * (٢٠ ديسمبر ٢٠٢٦ — ٢٧–٢٩ مللي في البروفايل)
     */
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onQueueChange = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        read();
      }, 800);
    };
    window.addEventListener("oqueue-change", onQueueChange);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener("payments-local-change", read);
      window.removeEventListener("oqueue-change", onQueueChange);
    };
    // القايمة جزء من الحساب: لما توصل، السند يخرج من هنا ويدخل من السيرفر — من غير فجوة.
  }, [listedPayments]);
  return rows;
}

export function usePartyBalanceMap(): PartyBalanceView {
  const { data: server } = useSuspenseQuery(partyBalancesQuery());
  const { data: serverInvoices } = useSuspenseQuery(invoicesQuery());
  const { data: serverPayments } = useSuspenseQuery(paymentsQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));
  const { data: counts } = useSuspenseQuery(docCountsQuery());
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const localPayments = useLocalPendingPayments();
  return useMemo(
    () => partyBalanceMapOf({ server, serverInvoices, serverPayments, customers, suppliers, counts, queue, writes, localPayments }),
    [server, serverInvoices, serverPayments, customers, suppliers, counts, queue, writes, localPayments],
  );
}

/**
 * The same map without suspense: `null` until every list it is built from is already on the device.
 *
 * Nothing is fetched here (`enabled: false`): a name list draws first and shows a balance beside a
 * name only when the device already holds the rows. Mena's rule, 14 December 2026: a balance beside
 * a name must never be something the list waits for, and the list must never pull every customer's
 * balance to draw itself.
 */
/**
 * الأرصدة من غير suspense: الشاشة بترسم الأسماء فورًا، والرقم بيوصل ورا.
 *
 * `usePartyBalanceMap` بيستنى الأرصدة والفواتير والسندات والطرفين وعدد المستندات **كلهم** قبل ما
 * الشاشة ترسم أي حاجة — على ٥٠٠٠ فاتورة ده كان بيضيف ~٩٠٠ مللي لفتح شاشة العملاء (مراجعة ٤٠).
 * الفرق عن `IfReady`: الاستعلامات هنا **شغالة** (enabled)، مش مقفولة — يعني الأرقام بتوصل فعلًا،
 * بس مش بتمنع الشاشة. اللي لسه ما وصلش بيتكتب «—»، مش صفر.
 */
export function usePartyBalanceMapLoose(): PartyBalanceView | null {
  const server = useQuery(partyBalancesQuery());
  // زي ما كانت بالحرف: الشاشة دي بتستنى القايمة تيجي، فمينفعش تتقفل — وإلا `ready` تفضل false
  // والخريطة تفضل null والأرقام تتحول لشرطات. التحويل للقاعدة في `usePartyBalanceMapDeviceFirst`.
  const serverInvoices = useQuery(invoicesQuery());
  const serverPayments = useQuery(paymentsQuery());
  const customers = useQuery(partiesQuery("customers"));
  const suppliers = useQuery(partiesQuery("suppliers"));
  const counts = useQuery(docCountsQuery());
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const localPayments = useLocalPendingPayments();
  const ready =
    server.data !== undefined &&
    serverInvoices.data !== undefined &&
    serverPayments.data !== undefined &&
    customers.data !== undefined &&
    suppliers.data !== undefined &&
    counts.data !== undefined;
  return useMemo(
    () =>
      ready
        ? partyBalanceMapOf({
            server: server.data,
            serverInvoices: serverInvoices.data,
            serverPayments: serverPayments.data,
            customers: customers.data,
            suppliers: suppliers.data,
            counts: counts.data,
            queue,
            writes,
            localPayments,
          })
        : null,
    [ready, server.data, serverInvoices.data, serverPayments.data, customers.data, suppliers.data, counts.data, queue, writes, localPayments],
  );
}

/**
 * **الرصيد اللي على الشاشة من الجهاز وحده** (٢١ ديسمبر ٢٠٢٦، طلب مينا: «حل جذري للتجميد»).
 *
 * `usePartyBalanceMap` بيستنى ست استعلامات — منهم `party_balances` نفسها — قبل ما الشاشة ترسم أي
 * حاجة، فأي بطء أو انقطاع في الشبكة بيوقف الشاشة على السيرفر. `usePartyBalanceMapLoose` شال الانتظار
 * لكنه لسه بيستنى صفوف السيرفر قبل ما يطلّع رقم، فبدون شبكة الرقم يفضل «—» للأبد.
 *
 * هنا الرقم جاهز بمجرد ما قوايم الجهاز تكون موجودة: العملاء والموردين والفواتير والسندات. صفوف
 * السيرفر بتتقرا في الخلفية للمقارنة بس (`disagreements`)، ومش شرط لظهور الرقم — ولو وصلت مختلفة،
 * الرقم المعروض ما بيتغيّرش: الجهاز يكسب (القاعدة الذهبية).
 */
export function usePartyBalanceMapDeviceFirst(): PartyBalanceView | null {
  const server = useQuery(partyBalancesQuery());
  /**
   * **القاعدة بتغطي الأرصدة** (٢٧ ديسمبر ٢٠٢٦): لو رجّعت خريطة، مش محتاجين قايمة الفواتير في الرام
   * خالص — الشاشة بتقرا الرقم من القاعدة. القراءة القديمة بتفضل شغالة كاحتياطي لما ترجع `null`.
   *
   * (التعريف ده كان اتحط بالغلط في `usePartyBalanceMapLoose` فوق، والرئيسية وقعت بـ
   * `ReferenceError: fromDb is not defined` على نسخة البوابة — ٢٧ ديسمبر ٢٠٢٦.)
   */
  const dbBalances = useQuery(localDbBalancesQuery());
  const fromDb = dbBalances.data ?? null;
  /**
   * **القوايم الكاملة ما تتحمّلش والقاعدة لسه بتحسب** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة ×8: الرئيسية
   * **ما وصلتش للمحتوى في ٨ ثواني** على أول تحميل بارد، وذاكرتها ٦٨٫٣ ميجا).
   *
   * الشرط كان `enabled: !fromDb` — و`fromDb` بتبقى `null` **وهي لسه بتحسب**، يعني الشرط بيفتح
   * التحميل في أسوأ لحظة: قبل ما القاعدة تجاوب. النتيجة: ١٠٬٨٣١ فاتورة + السندات بتتحمّل في الرام
   * على أول شاشة يفتحها المستخدم، والقاعدة بعدها تجاوب والرقم ييجي منها — والقايمة تفضل ماسكة
   * الذاكرة. نفس العيب اللي اتصلح في أرقام البيع (`localDbSalesQuery`) وفي `index.tsx`.
   *
   * القاعدة: التحميل **بس لما القاعدة ترد إنها مش قادرة** (`isSuccess && !data`) أو تفشل.
   */
  const dbAnswers = (dbBalances.isSuccess && !dbBalances.data) || dbBalances.isError;
  const serverInvoices = useQuery({ ...invoicesQuery(), enabled: dbAnswers });
  const serverPayments = useQuery({ ...paymentsQuery(), enabled: dbAnswers });
  /**
   * **مستندات الجهاز لما السيرفر ما يرجّعش حاجة** (٢٤ ديسمبر ٢٠٢٦، ٣١٤/٣٤١): الرصيد كان بيتحسب من
   * `invoicesQuery()` — وفي الوضع المحلي القايمة دي فاضية (السيرفر مش مصدر)، فالرصيد يطلع ٠ في
   * الرئيسية و«٣٠» في كشف الحساب. الجهاز هو المصدر: بنقرا مستنداته بنفس دالة `readAll` اللي شاشة
   * المنتجات بتستعملها.
   */
  const deviceInvoices = useReadAll<Invoice>("invoices", { enabled: dbAnswers });
  const devicePayments = useReadAll<Payment>("payments", { enabled: dbAnswers });
  const customers = useQuery(partiesQuery("customers"));
  const suppliers = useQuery(partiesQuery("suppliers"));
  /**
   * **صفوف الأطراف اللي الشاشة شايفاها** (٢٤ ديسمبر ٢٠٢٦، vc263).
   *
   * `partiesQuery` في الوضع المحلي بيقرا المدخل المحفوظ — واللي بيبقى **فاضي** لأن الأطراف لسه
   * في طابور الكتابة (`op:"party"`). فالخريطة كانت بتتبني بلا صفوف: الافتتاحي مش موجود خالص،
   * والمستندات لوحدها هي اللي بتتحسب ⇒ عميل افتتاحي ٤٠٠ وفاتورة ١٠ كان يبان **١٠**.
   * `readAll("parties")` بيدمج الطابور (نفس مصدر القايمة)، فالصفوف بتيجي كاملة بالافتتاحي.
   */
  const deviceParties = useReadAll<Party>("parties");
  const deviceFirst = !mayPush();
  const customerRows = deviceFirst
    ? deviceParties.filter((p) => !!p && (p as { party_type?: string }).party_type !== "supplier")
    : ((customers.data ?? []) as Party[]);
  const supplierRows = deviceFirst
    ? deviceParties.filter((p) => !!p && (p as { party_type?: string }).party_type === "supplier")
    : ((suppliers.data ?? []) as Party[]);
  const counts = useQuery(docCountsQuery());
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const localPayments = useLocalPendingPayments();
  /**
   * **الوضع المحلي: الرصيد من الجهاز دايمًا — السيرفر ما بيتسألش** (٢٦ ديسمبر ٢٠٢٦، عيب مينا:
   * «حسابات الموردين والعملاء كلها اتلخبطت»).
   *
   * كان الشرط `serverX.data?.length ? server : device` — يعني أول ما كويري الفواتير/السندات يرجّع
   * أي صفوف، الخريطة تتبني منها هي، ومستندات الجهاز تتشال من الحساب. في الوضع المحلي ده معناه:
   * الرئيسية وشاشة العملاء تحسب من قايمة ناقصة/قديمة، وكشف الحساب يحسب من مستندات الجهاز —
   * **نفس العميل ورقمين مختلفين**، من غير ما حاجة تتكتب غلط. وده كمان مخالف لقاعدة مينا: البرنامج
   * ما بيسألش سيرفر في الوضع المحلي.
   *
   * القاعدة دلوقتي: في الوضع المحلي المصدر هو الجهاز، دائمًا. بره الوضع المحلي (سيرفر حقيقي)
   * القايمة اللي رجّعها السيرفر هي المرجع زي الأول.
   */
  const localOnly = isLocalOnly();
  const invoiceRows = (localOnly || !serverInvoices.data?.length ? deviceInvoices : serverInvoices.data) as Invoice[];
  const paymentRows = (localOnly || !serverPayments.data?.length ? devicePayments : serverPayments.data) as Payment[];
  /**
   * **جهاز لسه ما نزّلش فواتير**: الفواتير اللي اتكتبت عليه لسه في الطابور، فاشتراط قايمة
   * المستندات كان بيخلي الخريطة `null` والرئيسية تقول **٠** على عميل عليه ٣٠ (٢٤ ديسمبر ٢٠٢٦، ٣١٤).
   */
  const ready =
    // القاعدة لما تغطي الأرصدة، القايمة مش بتحمّل — والجاهزية بتيجي منها.
    (invoiceRows.length > 0 || queue.length > 0 || !!fromDb) &&
    (deviceFirst ? deviceParties.length > 0 : customers.data !== undefined && suppliers.data !== undefined);
  return useMemo(
    () =>
      ready
        ? partyBalanceMapOf({
            server: server.data as PartyBalancesRows,
            serverInvoices: invoiceRows,
            serverPayments: paymentRows,
            customers: customerRows,
            suppliers: supplierRows,
            counts: (counts.data ?? null) as DocCounts | null,
            queue,
            writes,
            localPayments,
            openings: readPendingOpenings(storedUserId() ?? ""),
            dbBalances: fromDb,
          })
        : null,
    /**
     * **كل مصدر بيغذّي الخريطة في الاعتماديات** (٢٦ ديسمبر ٢٠٢٦): كانت ناقصة `invoiceRows` و
     * `paymentRows` و`deviceInvoices` و`devicePayments` و`deviceParties` و`ready` — فسند بيتكتب على
     * الجهاز كان ممكن يغيّر القايمة اللي الحساب بيتحسب منها من غير ما الخريطة تتحسب تاني، والرقم
     * القديم يفضل على الشاشة لحد ما حاجة تانية تتغيّر.
     */
    [
      ready,
      fromDb,
      localOnly,
      invoiceRows,
      paymentRows,
      deviceInvoices,
      devicePayments,
      deviceParties,
      customerRows,
      supplierRows,
      server.data,
      serverInvoices.data,
      serverPayments.data,
      customers.data,
      suppliers.data,
      counts.data,
      queue,
      writes,
      localPayments,
    ],
  );
}

export function usePartyBalanceMapIfReady(): PartyBalanceView | null {
  const server = useQuery({ ...partyBalancesQuery(), enabled: false });
  const serverInvoices = useQuery({ ...invoicesQuery(), enabled: false });
  const serverPayments = useQuery({ ...paymentsQuery(), enabled: false });
  const customers = useQuery({ ...partiesQuery("customers"), enabled: false });
  const suppliers = useQuery({ ...partiesQuery("suppliers"), enabled: false });
  const counts = useQuery({ ...docCountsQuery(), enabled: false });
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const ready =
    server.data !== undefined &&
    serverInvoices.data !== undefined &&
    serverPayments.data !== undefined &&
    customers.data !== undefined &&
    suppliers.data !== undefined &&
    counts.data !== undefined;
  return useMemo(
    () =>
      ready
        ? partyBalanceMapOf({
            server: server.data as PartyBalancesRows,
            serverInvoices: serverInvoices.data as Invoice[],
            serverPayments: serverPayments.data as Payment[],
            customers: customers.data as Party[],
            suppliers: suppliers.data as Party[],
            counts: (counts.data ?? null) as DocCounts | null,
            queue,
            writes,
          })
        : null,
    [ready, server.data, serverInvoices.data, serverPayments.data, customers.data, suppliers.data, counts.data, queue, writes],
  );
}

/**
 * سطور حركة الصنف اللي لسه على الجهاز — من المكان الواحد اللي بيجمّع الطابور.
 *
 * الشاشة ما بتقراش هوكس الطابور بنفسها: القاعدة إن أي تجميع لكتابات الطابور بيحصل في الملف ده
 * (money-sources.test.ts بيحرسها). الشاشة بتاخد السطور جاهزة.
 */
export function usePendingMovementRows(productId: string, warehouseName: (id: string) => string): Movement[] {
  const pending = usePendingInvoices();
  const writes = usePendingWrites();
  return useMemo(() => {
    if (!productId) return [];
    const transfers = writes
      .filter((w): w is Extract<QueuedWrite, { op: "transfer" }> => w.op === "transfer" && w.args.productId === productId)
      .map((w) => ({ qid: w.qid, from: w.args.from, to: w.args.to, qty: Number(w.args.qty) || 0, createdAt: w.createdAt }));
    const mine = pending.filter((i) => (i.invoice_items ?? []).some((it) => it.product_id === productId));
    return pendingMovementRows(productId, mine as never, transfers, warehouseName);
  }, [productId, pending, writes, warehouseName]);
}

/** Products with queued invoices' stock effect applied. */
/** An item typed or corrected on the device that has not reached the server yet. */
export type PendingProduct = Product & { pending: true; lastError?: string | undefined };

/** True for a row the list is showing from the device, not from the server. */
export function isPendingProduct(p: Product): p is PendingProduct {
  return (p as PendingProduct).pending === true;
}

/** The queued item writes, as rows the list can show: a new item appears, an edit replaces its row. */
export function pendingAsProducts(writes: QueuedWrite[]): PendingProduct[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "product" }> => w.op === "product")
    .map((w) => ({
      ...(w.args.payload as Omit<Product, "id" | "created_at">),
      // A new item already has its id: the one the queue will send, so a retry lands on the same row.
      id: w.args.id ?? w.clientId,
      created_at: new Date(w.createdAt).toISOString(),
      pending: true as const,
      lastError: w.lastError,
    }));
}

/** Server items, the queued item writes laid over them, and the stock of queued invoices. */
export function mergePendingProducts(products: Product[], pending: PendingProduct[]): Product[] {
  if (pending.length === 0) return products;
  const queued = new Map(pending.map((p) => [p.id, p]));
  const out = products.map((p) => {
    const edit = queued.get(p.id);
    return edit ? { ...p, ...edit } : p;
  });
  const known = new Set(products.map((p) => p.id));
  return [...pending.filter((p) => !known.has(p.id)), ...out];
}

/**
 * إيقاف صنف أو رجوعه، لسه على الجهاز: لكل صنف آخر كتابة اتسجّلت، عشان آخر قرار هو اللي يظهر.
 */
export function pendingStops(writes: QueuedWrite[]): Map<string, string | null> {
  const m = new Map<string, string | null>();
  for (const w of writes) if (w.op === "product_stop") m.set(w.args.id, w.args.stoppedAt);
  return m;
}

/** The list shows a stop (or a restore) that is still waiting on the device the same way it will once it lands. */
export function applyPendingStops(products: Product[], stops: Map<string, string | null>): Product[] {
  if (stops.size === 0) return products;
  return products.map((p) => (stops.has(p.id) ? { ...p, stopped_at: stops.get(p.id) ?? null } : p));
}

export interface PendingTransfer {
  from: string;
  to: string;
  productId: string;
  qty: number;
}

/** Transfers still on the device, oldest first, as the stock movements they already are. */
export function pendingTransfers(writes: QueuedWrite[]): PendingTransfer[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "transfer" }> => w.op === "transfer")
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((w) => ({ from: w.args.from, to: w.args.to, productId: w.args.productId, qty: w.args.qty }));
}

/**
 * Per-warehouse quantities with the transfers that have not been sent yet applied: the shelf he is
 * looking at is the shelf the server will have once the queue lands, not the one before the move.
 */
export function applyPendingTransfers(stock: ProductStock[], transfers: PendingTransfer[]): ProductStock[] {
  return applyWarehouseMovements(
    stock,
    transfers.flatMap((t) => transferStockMovements(t.from, t.to, t.productId, t.qty)),
  );
}

/** The per-warehouse stock with any set of movements applied: transfers and deleted invoices alike. */
export function applyWarehouseMovements(stock: ProductStock[], movements: StockMovement[]): ProductStock[] {
  if (movements.length === 0) return stock;
  const delta = warehouseDeltas(movements);
  const rows = new Map<string, ProductStock>();
  for (const row of stock) rows.set(warehouseStockKey(row.warehouse_id, row.product_id), { ...row });
  for (const [k, change] of delta) {
    const row = rows.get(k);
    if (row) {
      rows.set(k, { ...row, qty: Number(row.qty) + change });
      continue;
    }
    // A warehouse that had no line for this item yet: the transfer brings the first quantity in.
    const [warehouseId, productId] = k.split(":");
    rows.set(k, { product_id: productId as string, warehouse_id: warehouseId as string, qty: change });
  }
  return [...rows.values()];
}

/** A transfer still on the device, as a row for the log the screen shows. */
export type PendingTransferRow = StockTransfer & { pending?: true };

export function pendingAsTransfers(writes: QueuedWrite[], nameOf: (id: string) => string | null = () => null): PendingTransferRow[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "transfer" }> => w.op === "transfer")
    .map((w) => ({
      id: w.clientId,
      from_warehouse: w.args.from,
      to_warehouse: w.args.to,
      product_id: w.args.productId,
      product_name: nameOf(w.args.productId),
      qty: w.args.qty,
      created_at: new Date(w.createdAt).toISOString(),
      pending: true as const,
    }));
}

/**
 * The transfer log, with the ones still on the device at the top: their quantities have already
 * moved on this screen, so a log that left them out would disagree with the shelves it sits under.
 */
export function useTransfersWithPending(): PendingTransferRow[] {
  const { data } = useSuspenseQuery(transfersQuery());
  const { data: products } = useSuspenseQuery(productsQuery());
  const writes = usePendingWrites();
  return useMemo(() => {
    const pending = pendingAsTransfers(writes, (id) => products.find((p) => p.id === id)?.name ?? null);
    return pending.length ? [...pending, ...data] : data;
  }, [data, products, writes]);
}

/** The per-warehouse stock on screen includes the transfers still waiting on the device. */
export function useStockWithPending(): ProductStock[] {
  const { data } = useSuspenseQuery(stockQuery());
  const writes = usePendingWrites();
  return useMemo(
    () => applyWarehouseMovements(data, [...queuedTransferMovements(writes), ...queuedDeleteMovements(writes), ...queuedCountMovements(writes)]),
    [data, writes],
  );
}

/** The price list chosen on the device, while the change is still on its way to the server. */
export function pendingDefaultList(writes: QueuedWrite[]): string | undefined {
  let id: string | undefined;
  for (const w of writes) if (w.op === "price_list_default") id = w.args.id;
  return id;
}

export function usePriceListsWithPending(): PriceList[] {
  const { data } = useSuspenseQuery(priceListsQuery());
  const writes = usePendingWrites();
  return useMemo(() => {
    const rows = applyDeletes(data, pendingDeletedIds(writes, "price_list_delete"));
    // **القايمة اللي لسه على الجهاز بتظهر في القايمة** (٢٣ ديسمبر ٢٠٢٦، ٢٨١): «قائمة جديدة» كانت
    // بتقول «اتعملت» وهي متسجّلة في الطابور بس — فالشاشة تفضل فاضية والمستخدم مش قادر يحط أسعار.
    // القايمة اللي في الطابور صف زي أي صف: معرّفها `clientId` اللي الجهاز دّاه قبل ما تتبعت.
    const created: PriceList[] = [];
    const renamed = new Map<string, string>();
    for (const w of writes) {
      if (w.op !== "price_list") continue;
      const args = w.args as { id?: string; name?: string };
      const name = String(args.name ?? "").trim();
      if (!name) continue;
      if (args.id) renamed.set(args.id, name);
      else created.push({ id: w.clientId, name, is_default: false, created_at: new Date(w.createdAt).toISOString() });
    }
    const named = renamed.size === 0 ? rows : rows.map((l) => (renamed.has(l.id) ? { ...l, name: renamed.get(l.id) ?? l.name } : l));
    const withCreated = created.length === 0 ? named : [...created, ...named];
    const id = pendingDefaultList(writes);
    return id ? withCreated.map((l) => ({ ...l, is_default: l.id === id })) : withCreated;
  }, [data, writes]);
}

/** Item prices typed on the device, keyed `list:item`, zero meaning «not in this list». */
export function pendingListPrices(writes: QueuedWrite[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of writes) if (w.op === "list_price") m.set(`${w.args.listId}:${w.args.productId}`, w.args.price);
  return m;
}

export function applyPendingListPrices(prices: PriceListPrice[], pending: Map<string, number>): PriceListPrice[] {
  if (pending.size === 0) return prices;
  const out = prices.map((p) => {
    const typed = pending.get(`${p.list_id}:${p.product_id}`);
    return typed === undefined ? p : { ...p, price: typed };
  });
  const known = new Set(prices.map((p) => `${p.list_id}:${p.product_id}`));
  for (const [key, price] of pending) {
    // Zero is «this item is not in this list», which is the absence of a row, not a row of zero.
    if (known.has(key) || price === 0) continue;
    const [listId, productId] = key.split(":");
    out.push({ list_id: listId, product_id: productId, price } as PriceListPrice);
  }
  return out;
}

/** The list prices on screen are the ones that will be sent, not the ones the server still has. */
export function usePriceListPricesWithPending(): PriceListPrice[] {
  const { data } = useSuspenseQuery(priceListPricesQuery());
  const writes = usePendingWrites();
  return useMemo(() => applyPendingListPrices(data, pendingListPrices(writes)), [data, writes]);
}

/** Categories made on the device: they belong in the list and in every picker at once. */
export function pendingAsCategories(writes: QueuedWrite[]): ProductCategory[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "category" }> => w.op === "category")
    .map((w) => ({
      id: w.args.id ?? w.clientId,
      company_id: "",
      name: w.args.name,
      created_at: new Date(w.createdAt).toISOString(),
    }));
}

export function useCategoriesWithPending(): ProductCategory[] {
  const { data } = useSuspenseQuery(categoriesQuery());
  const writes = usePendingWrites();
  return useMemo(() => {
    const deleted = pendingDeletedIds(writes, "category_delete");
    // A category made and then deleted on the device never has to be sent at all.
    const pending = applyDeletes(pendingAsCategories(writes), deleted);
    const rows = applyDeletes(data, deleted);
    return pending.length ? [...rows, ...pending] : rows;
  }, [data, writes]);
}

/** Items moved to a category and still on the device, so the list regroups at once. */
export function pendingCategoryMoves(writes: QueuedWrite[]): Map<string, string | null> {
  const m = new Map<string, string | null>();
  for (const w of writes) {
    if (w.op !== "product_categories") continue;
    for (const id of w.args.ids) m.set(id, w.args.categoryId);
  }
  return m;
}

export function applyPendingCategoryMoves(products: Product[], moves: Map<string, string | null>): Product[] {
  if (moves.size === 0) return products;
  return products.map((p) => (moves.has(p.id) ? { ...p, category_id: moves.get(p.id) ?? null } : p));
}

/** Sale prices typed in bulk and still on the device: the list shows the new price at once. */
export function pendingSalePrices(writes: QueuedWrite[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of writes) {
    if (w.op !== "sale_prices") continue;
    for (const [id, price] of Object.entries(w.args.prices)) m.set(id, Number(price));
  }
  return m;
}

/** The price on screen is the price that will be sent, not the one the server still has. */
export function applyPendingSalePrices(products: Product[], prices: Map<string, number>): Product[] {
  if (prices.size === 0) return products;
  return products.map((p) => (prices.has(p.id) ? { ...p, sale_price: prices.get(p.id) as number } : p));
}

/** The queued item writes of the signed-in user; updates when the queue changes. */
export function usePendingProducts(): PendingProduct[] {
  const writes = usePendingWrites();
  return useMemo(() => pendingAsProducts(writes), [writes]);
}

/** مصفوفة فاضية واحدة للكل — مرجع ثابت عشان الميموهات ما تفقدش قيمتها كل رندر. */
const EMPTY_INVOICES: Invoice[] = [];
/** قايمة فاضية ثابتة للسندات: نفس المرجع كل رندر، فالميمو ما بيتحركش. */
const EMPTY_PAYMENTS: Payment[] = [];

/**
 * **«متوفر: ٠» لما الرقم لسه ما وصلش** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٩).
 *
 * الأصناف كانت بتتعرض كلها «متوفر: ٠» في شاشة الفاتورة: الرصيد المعروض = المخزّن + حركة المستندات،
 * ولما مستندات الجهاز تكون فاضية وقايمة السيرفر لسه بتتحمّل، الحساب بيرجع صفر لكل صنف — رقم كدبة
 * معناه «مفيش بضاعة»، واللي بيقراه يطلب شراء أو يبيع وهو مش عارف.
 *
 * الدالة دي بتقول «لسه بيتحمّل» بدل ما تقول صفر، والشاشة تكتبها بالكلام.
 */
export function stockFiguresPending(deviceInvoiceCount: number, serverPending: boolean): boolean {
  return deviceInvoiceCount === 0 && serverPending;
}

export function useStockFiguresPending(): boolean {
  const deviceInvoices = useReadAll<Invoice>("invoices");
  const serverInvoicesForStock = useQuery(invoicesQuery());
  return stockFiguresPending(deviceInvoices.length, serverInvoicesForStock.isPending);
}

/**
 * **البنود اللي على الجهاز بلا سطور بتاخد سطورها من مخزن البنود، واللي عندها سطور بتفضل زي ما هي**
 * (٢٤ ديسمبر ٢٠٢٦).
 *
 * `attachLinesToInvoices` بتكتب سطور المستند من المخزن و**بتفضّي اللي مش موجود فيه** — والفاتورة اللي
 * اتولدت على الجهاز للتو (شراء ٥ حالًا) سطورها في صفها بس، لسه ما دخلتش مخزن البنود. لو استخدمناها
 * زي ما هي، الشراء الجديد ياخد صفر حركة تاني — نفس العيب اللي بنصلحه. فالقاعدة هنا: سطور المستند لو
 * موجودة، وإلا سطور المخزن.
 */
function withMirrorLines(rows: Invoice[], lines: InvoiceItem[]): Invoice[] {
  const byInvoice = new Map<string, InvoiceItem[]>();
  for (const it of lines) {
    const key = it?.invoice_id;
    if (!key) continue;
    const bucket = byInvoice.get(key);
    if (bucket) bucket.push(it);
    else byInvoice.set(key, [it]);
  }
  /**
   * **سطور المستند (المخزن) تكسب على سطور القايمة** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc377/vc378:
   * الفاتورة اتعدّلت ٢→٦، صف المستند بقى `qty: [6]`، و`/products` فضل **٨** = 10−2).
   *
   * القاعدة القديمة كانت «سطور الصف لو موجودة، وإلا سطور المخزن» — وصف القايمة عنده سطور **قديمة**
   * (٢) من وقت الحفظ الأول، فالمخزون كان بيتحسب منها للأبد. الصف في القايمة مرايا؛ المستند
   * (`invoice:<id>`) هو اللي بيتكتب وقت الحفظ والتعديل. اللي بيتكتب آخر هو اللي بيكسب.
   */
  return rows.map((r) => {
    const own = byInvoice.get(r.id);
    if (own && own.length > 0) return { ...r, invoice_items: own };
    return r;
  });
}

export function useProductsWithPending(): Product[] {
  const { data } = useSuspenseQuery(productsQuery());
  const queue = usePendingQueue();
  /**
   * **كل صفوف الطابور على الجهاز، مش مفتاح نطاق واحد** (٢٤ ديسمبر ٢٠٢٦، ٣٣٩): `usePendingQueue`
   * بتقرا `oqueue-v2:<uid>:<cacheScope>`، والنطاق بيتحدد بعد أول رسم — فلو الصفوف مكتوبة تحت نطاق
   * تاني، قراءة المخزون تلاقي طابور فاضي والفاتورة تختفي من الحساب. `readDeviceQueue` بتقرا كل
   * المفاتيح وتضمّهم بمعرّف الصف.
   */
  const scopedQueue = usePendingQueue();
  const queueForStock = useMemo<QueuedInvoice[]>(() => {
    const uid = storedUserId();
    const all = (uid ? readDeviceQueue(uid) : []) as unknown as QueuedInvoice[];
    if (all.length === 0) return scopedQueue;
    const seen = new Set(all.map((q) => q.localId));
    const extra = scopedQueue.filter((q) => !seen.has(q.localId));
    return extra.length > 0 ? [...all, ...extra] : all;
  }, [scopedQueue]);
  /**
   * **الطابور المقروء بالمعرّف مش بالنطاق** (٢٤ ديسمبر ٢٠٢٦، دليل التخزين): الفاتورة على جهاز
   * المراجع مكتوبة تحت `oqueue-v2:<uid>:local-company-…`، و`readQueue` بتقرا مفتاح نطاق واحد —
   * فلو النطاق اختلف، الطابور يبان فاضي والبيع ما بيتحسبش: الأصناف ٢٠ وحركة الصنف ١٨.
   * الحساب بقى على القايمة الكاملة (`queueForStock`).
   */
  const pending = useMemo(() => pendingAsInvoices(queueForStock), [queueForStock]);
  const writes = usePendingWrites();
  /**
   * **الفواتير المحفوظة على الجهاز بتحرّك الرصيد** (٢٣ ديسمبر ٢٠٢٦): الحفظ ما بيكتبش `products.qty`
   * (الكتابة مقفولة بانتظار موافقة مينا)، فالصنف اللي اتباع منه ٢ كان بيفضل رصيده زي ما هو.
   * الرقم المعروض بقى = المخزّن + حركة المستندات المحفوظة (`stock-onhand.ts`)، ولو لسه في الطابور
   * فـ`applyPendingStock` بتحسبه — عشان كده اللي في الطابور بيتستثنى هنا.
   */
  /**
   * **مستندات الجهاز بلا شرط على راية الوضع** (٢٣ ديسمبر ٢٠٢٦، ٣٠٩): القراءة كانت `enabled:
   * isLocalOnly()`، والراية بتتحدد بعد أول رسم — فشاشة تقرا الفواتير وشاشة لأ، ونفس الصنف يطلع
   * **١٨** في الأصناف و**٢٠** في المخزون. `useReadAll` بتقرا من الجهاز على طول (الطابور + الميرور).
   */
  const deviceInvoices = useReadAll<Invoice>("invoices");
  /**
   * **مستندات السيرفر بدل ما الجهاز يبقى فاضي** (٢٤ ديسمبر ٢٠٢٦، ٣٣٩): الحركة كانت بتتحسب من
   * `useReadAll("invoices")` بس — ولو مرايا الفواتير على الجهاز فاضية، **فاتورة شراء محفوظة مش
   * بتنزل في الأصناف ولا المخزون** بينما حركة الصنف (اللي بتقرا من القايمة) بتوريها. الشراء اللي
   * اتزامن مش في الميرور، فبناخد قايمة السيرفر زي ما هي لما الجهاز ما يكونش عنده حاجة.
   */
  const serverInvoicesForStock = useQuery(invoicesQuery());
  /**
   * **مصفوفة فاضية ثابتة، مش `?? []`** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٨): `?? []` بيعمل مصفوفة جديدة كل
   * رندر لما السيرفر لسه ما ردّش، فمرجع `baseInvoices` بيتغيّر → `savedInvoices` → `everRecorded`
   * بيتحسبوا من الأول في كل ضغطة حرف (٣١ مللي × ٧٠ ألف بند على بيانات مينا).
   */
  /**
   * **البنود من مخزنها** (٢٤ ديسمبر ٢٠٢٦، بلاغ مينا: «فاتورة المشتريات مش بتزوّد المخزون»).
   *
   * `useReadAll("invoices")` بتقرا قايمة الفواتير اللي على الجهاز، والقايمة دي بتتنزّل بأعمدة الرأس
   * بس (`INVOICE_DOWNLOAD_COLS`) — **بلا بنود**. وحساب المخزون بيمشي على بنود المستندات، فكل مستند
   * محفوظ كان بيدّي **صفر حركة**؛ اللي بيتحسب بس هو اللي لسه في الطابور. فصنف اتشرى ٥ في فاتورة
   * محفوظة كان يفضل ٠، والبيع كمان ما بينقصش.
   *
   * البنود موجودة على الجهاز في `invoice_items` (مخزن البنود). بنضمّها للقايمة قبل الحساب.
   */
  const deviceLines = useDeviceInvoiceLines();
  const baseInvoices = useMemo(() => {
    const rows = deviceInvoices.length > 0 ? deviceInvoices : (serverInvoicesForStock.data ?? EMPTY_INVOICES);
    if (deviceLines.length === 0) return rows;
    /**
     * **بنود صف المستند بتكسب دايمًا** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc377: فاتورة عدّلتها ٢→٦،
     * صف المستند بقى `qty: [6]`، و`/products` فضل **٨** بدل **٤**).
     *
     * الشرط القديم كان بيستخدم بنود الجهاز **بس** لو فيه صف في القايمة ناقص بنود. والقايمة عندها
     * بنود **قديمة** (٢) — مش ناقصة — فالحساب كان بيمشي على القديم. المستند (`invoice:<id>`) هو
     * الأصل والقايمة مرايا، فالبنود بتتطبّق من المستند كل ما تكون موجودة.
     */
    return withMirrorLines(rows, deviceLines);
  }, [deviceInvoices, serverInvoicesForStock.data, deviceLines]);
  /**
   * **كل مستند على الجهاز، حتى اللي اتعلّم «اتبعت»** (٢٤ ديسمبر ٢٠٢٦، ٣٣٩): الطابور بيفضل شايل
   * الفاتورة، و`pendingAsInvoices` بتستثني اللي `invoiceSent`، ولو الفاتورة دي مش في ميرور الجهاز
   * كمان (الوضع المحلي) **محدش بيحسبها** — فالشراء ١٠ والبيع ٢ ما بيحركوش الأصناف، بينما حركة الصنف
   * (اللي بتقرا قايمة تانية) بتوريهم. بنضمّ صفوف الطابور كلها للمستندات؛ اللي لسه معلّق بيتحسب مرة
   * واحدة لأن `applySavedStockAfterCounts` بتستثني معرّفات الطابور (`queuedIds`).
   */
  const queueInvoices = useMemo(
    () =>
      queueForStock
        .filter((q) => q?.invoice && q.kind !== "update")
        .map(
          (q) =>
            ({
              id: q.localId,
              ...q.invoice,
              created_at: q.invoice.created_at ?? new Date(q.createdAt).toISOString(),
              invoice_items: (q.items ?? []) as InvoiceItem[],
            }) as unknown as Invoice,
        ),
    [queueForStock],
  );
  /**
   * **تعديل لسه في الطابور: بنوده هي الصح** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc375: فاتورة ٢ قطعة
   * عدّلتها لـ٤، الفاتورة بقت ٤/٤٠٠ وصف الطابور شايل ٤ قطع، والمخزون فضل **٨** — المفروض ٦).
   *
   * `pendingAsInvoices` و`queueInvoices` بيستثنوا `kind === "update"` عن قصد (التعديل مش فاتورة
   * جديدة)، فمحدش كان بيطبّق بنوده على حساب المخزون: الحساب بيفضل على المستند المحفوظ ببنوده
   * القديمة. المستند المحفوظ ما بيتكتبش وقت التعديل (التعديل بيستنى السيرفر في الطابور)، فالرقم
   * يفضل غلط لحد ما يتزامن — وده ما بيحصلش في الوضع المحلي خالص.
   *
   * القاعدة: **الطابور أحدث من المستند**، فبنود التعديل المعلّق بتحل محل بنود المستند في حساب المخزون.
   */
  const queuedEditLines = useMemo(() => {
    const map = new Map<string, InvoiceItem[]>();
    for (const q of queueForStock) {
      if (q?.kind !== "update") continue;
      const id = String((q as unknown as { invoiceId?: string }).invoiceId ?? "");
      if (!id) continue;
      map.set(id, (q.items ?? []) as InvoiceItem[]);
    }
    return map;
  }, [queueForStock]);
  const savedInvoices = useMemo(() => {
    const seen = new Set<string>();
    const out: Invoice[] = [];
    for (const inv of [...baseInvoices, ...queueInvoices]) {
      const key = String(inv?.id ?? "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const edited = queuedEditLines.get(key);
      out.push(edited ? ({ ...inv, invoice_items: edited } as Invoice) : inv);
    }
    return out;
  }, [baseInvoices, queueInvoices, queuedEditLines]);
  const queuedIds = useMemo(() => new Set(queue.map((q) => q.localId)), [queue]);
  // لحظة كل عدّ معتمد: الرصيد المعروض بيبدأ منها، والمستندات اللي بعدها بس هي اللي بتتحرك عليه.
  const countTimes = useCountTimes(storedUserId());
  // **الرصيد اللي اتكتب بإيد المستخدم** (٢٩ ديسمبر ٢٠٢٦): علامة محلية بتتكتب مع تعديل الكمية نفسه.
  const recordedByHand = useRecordedProducts(storedUserId());
  // **سقف تشغيل الرصيد المخزّن** (٢٤ ديسمبر ٢٠٢٦): المستندات الأقدم منه بتتحسب وقت العرض زي الأول.
  const stockCutover = useMemo(() => (APPLY_STOCK_ON_SAVE ? stockCutoverAt(storedUserId()) : null), []);
  /**
   * **الصنف اللي لسه في طابور الكتابة لازم يدخل الحساب قبل الحركات** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع).
   *
   * الصنف الجديد مش في `data` (الميرور) — هو في `owrites-v1`. فـ`applyPendingStock` كانت بتدور عليه
   * في قايمة مفيهوش، والبيع ما بيتحسبش، وبعدها `pendingAsProducts` تضيفه بـ٢٠. الترتيب بقى: نضم
   * صفوف الطابور الأول، وبعدين نطبّق حركات المستندات على القايمة الكاملة.
   */
  const withPendingItems = useMemo(() => mergePendingProducts(data, pendingAsProducts(writes)), [data, writes]);
  /**
   * **الأصناف اللي عمرها ما اتسجل لها رصيد** (٢٤ ديسمبر ٢٠٢٦): أي بند في فاتورة (بيع أو شراء) أو عدّ
   * معتمد معناه إن الرصيد اتسجل. اللي مفيش له ولا واحد منهم بياخد «الرصيد مش متسجل» بدل «خلص».
   */
  const everRecorded = useMemo(() => {
    const ids = new Set<string>(countTimes.keys());
    for (const id of recordedByHand) ids.add(id);
    for (const inv of savedInvoices ?? []) {
      for (const it of (inv?.invoice_items ?? []) as Array<{ product_id?: string | null }>) {
        if (it?.product_id) ids.add(String(it.product_id));
      }
    }
    for (const q of queue) {
      for (const it of (q?.items ?? []) as Array<{ product_id?: string | null }>) {
        if (it?.product_id) ids.add(String(it.product_id));
      }
    }
    return ids;
  }, [countTimes, recordedByHand, savedInvoices, queue]);
  /**
   * **«مش متسجل» ما تتقالش قبل ما الفواتير تبقى معروفة** (٢٧ ديسمبر ٢٠٢٦، الوالد): الشرط كان
   * «الصنف مش في أي بند محمّل» — فصنف بنوده لسه ما نزلتش كان يطلع «عمره ما اتسجل» وهو متسجل. القاعدة:
   * «مش متسجل» تتحسب بس لما قايمة الفواتير على الجهاز تكون **كاملة**؛ ولو لسه بتنزل، الصنف ياخد
   * «خلص» (زي الحالة العادية) مش تهمة إن رصيده مش متسجل. نفس قاعدة «مش معروف ≠ صفر».
   */
  const invoicesKnown = !useNotLoaded("invoices");
  const __out = useMemo(
    () =>
      applyPendingSalePrices(
        applyPendingCategoryMoves(
          applyPendingStops(
              /**
               * **العدّ المعتمد قاعدة، مش حركة** (٢٣ ديسمبر ٢٠٢٦، ٣١٨/٣٠٩): الرصيد = آخر عدّ + حركة
               * المستندات اللي بعده. الشاشات كلها (أصناف · مخزون · حركة الصنف) بتقرا من هنا، فالجرد
               * بيظهر في التلاتة، والبيع بعده بينقص منه.
               */
              /**
               * **المستند المحفوظ بقى جوّه الرصيد المخزّن** (٢٤ ديسمبر ٢٠٢٦): لما `APPLY_STOCK_ON_SAVE`
               * اشتغل، الحفظ بيخصم/يزوّد `products.qty` نفسه. فإضافة حركة المستندات المحفوظة فوق
               * الرقم تبقى حساب مزدوج — اللي بيتحسب هنا الطابور بس (اللي لسه ما اتكتبش).
               */
              applySavedStockAfterCounts(
                applyPendingStock(
                  withPendingItems,
                  pending,
                  writes,
                  queue,
                  // المستندات اللي حركتها لسه بتتحسب فوق الرقم المخزّن — العكس بيتضاف لها بس.
                  new Set(
                    (APPLY_STOCK_ON_SAVE ? beforeCutoverDocs(savedInvoices ?? [], stockCutover) : (savedInvoices ?? [])).map(
                      (i) => i.id,
                    ),
                  ),
                ),
                APPLY_STOCK_ON_SAVE ? beforeCutoverDocs(savedInvoices ?? [], stockCutover) : (savedInvoices ?? []),
                countTimes,
                queuedIds,
              ),
            pendingStops(writes),
          ),
          pendingCategoryMoves(writes),
        ),
        pendingSalePrices(writes),
      ).map((p) => {
        /**
         * **الكارت بيعرض الرصيد المخزّن** (٢٨ ديسمبر ٢٠٢٦، قرار مينا بعد قياس عشرة أصناف: «الصح رقم
         * المخزون»). الرقم المحسوب من المستندات بيتحفظ في `qty_docs` عشان أي شاشة تقدر تقول إن
         * الاتنين مختلفين — لكن اللي بيتعرض هو المخزّن، مش المجموع المتضخّم.
         *
         * مثال من القياس: الاصيل تشكيلة ٢ج — المخزّن ١٢٤، والمجموع ١٬٩٥٤ · كفتة بداية ٤٥ قصاد
         * ٥٬٤٠٧ · كبدة بقري طبق ٨ قصاد −١٢.
         */
        const id = String((p as { id?: string }).id ?? "");
        const stored = Number(data.find((row) => String(row.id) === id)?.qty);
        const computed = Number((p as { qty?: number }).qty) || 0;
        return {
          ...p,
          qty: Number.isFinite(stored) ? stored : computed,
          qty_docs: Math.round(computed * 1000) / 1000,
          qty_recorded: everRecorded.has(id) ? true : invoicesKnown ? false : undefined,
        };
      }),
    [data, pending, writes, queue, savedInvoices, queuedIds, countTimes, invoicesKnown],
  );
  return __out;
}

/** Remove a queued invoice the user no longer wants to send. */
export async function discardPending(localId: string) {
  const uid = await currentUserId();
  if (uid) removeQueued(uid, localId);
}

/**
 * عدد المستندات اللي لسه على الجهاز وما اترفعتش.
 *
 * السطر في شاشة العملاء والموردين كان بيعدّ سندات الفواتير بس، فسند قبض اتعمل أوفلاين ما كانش
 * بيتحسب خالص — الشاشة تقول مفيش حاجة معلقة والمستند موجود. العدّ دلوقتي بيجمع طابور الفواتير
 * مع اللي في طابور الكتابة من المستندات الجديدة (سند، مصروف، عرض سعر، عهدة).
 */
const DOCUMENT_WRITE_OPS = new Set(["payment", "expense", "quotation", "advance"]);

/**
 * **المحلي مش «لسه ما اترفعش»** (٢٠ ديسمبر ٢٠٢٦): الكارت في الرئيسية كان بيعدّ كل صف في الطابور، وفي
 * الشركة اللي فيها مستخدم واحد كل فاتورة بتفضل في الطابور — فالرقم يكبر طول اليوم على شغل محفوظ
 * تمامًا. الصفوف المحلية بتتفلتر هنا. (اللي بيسأل «كام مستند على الجهاز» بيعُدّ حاجة تانية.)
 */
export function countPendingDocuments(
  queue: Array<{ local?: boolean }>,
  writes: Array<{ op: string; local?: boolean }>,
): number {
  /**
   * **الوضع المحلي مفيش فيه «مستني الإرسال»** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد): الصف محفوظ على الجهاز
   * وخلاص. الصفوف القديمة اللي اتكتبت قبل الإصلاح (بلا `local`) كانت بتفضل تتحسب، فالبانر يقول
   * «٢ لسه ما اترفعوش» للأبد.
   */
  if (isLocalOnly()) return 0;
  return (
    queue.filter((q) => !q.local).length +
    writes.filter((w) => !w.local && DOCUMENT_WRITE_OPS.has(w.op)).length
  );
}
