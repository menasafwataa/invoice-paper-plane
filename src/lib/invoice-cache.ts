import type { QueryClient } from "@tanstack/react-query";
import { indexForgetInvoice, indexRememberInvoice } from "./party-index";
import type { Invoice, InvoiceItem, Payment, Product, ProductStock } from "./types";
import { markOfflineStale, markListLive, readOfflineEntry, readSavedEntryNamed, writeOfflineEntry, writeOfflineEntryVerified } from "./offline-cache";
import { invoiceStockMovements, productDeltas } from "./local-ledger";
import { appendMovements, movementsForInvoice, readMovements, reversalFor } from "./stock-ledger-store";
import { APPLY_STOCK_ON_SAVE } from "./local-products";
import { readWrites, writeOrQueue } from "./write-queue";

/**
 * كتابة المستند على الجهاز ما ثبتتش (القراءة بعد الكتابة ما لقتش الصف).
 * الحفظ بيوقف عليها بدل ما يعدّي على إنه نجح — صف في القايمة بلا مستند = فاتورة ما تفتحش.
 */
export class InvoiceWriteFailedError extends Error {
  constructor(public readonly invoiceId: string) {
    super(`invoice document was not written to the device: ${invoiceId}`);
    this.name = "InvoiceWriteFailedError";
  }
}
import { storedUserId } from "./auth-session";
import { stockTrace } from "./stock-trace";
import { InvoiceWithoutItemsError } from "./offline-queue";
import { roleOnDevice, scopeKey } from "./rep-scope";
import { yieldToUi } from "./sync-scheduler";
import { noteMirrorEvent } from "./mirror-log";

/** What the screens keep in the query cache about invoices, and how to keep it right after a delete. */

/**
 * كل قايمة فواتير في الكاش، بأول جزء من مفتاحها.
 *
 * **المفتاح مش اسم القايمة لوحده** (٢٠ ديسمبر ٢٠٢٦): تاريخ الفواتير هو `["invoices", scopeKey()]`
 * و`scopeKey()` بترجّع `owner`/`manager`/`self`/`none`، والصفحة هي `["invoices_page", 300, scope]`،
 * وكشف الطرف `["party_invoices", id]`. القراءة بالمفتاح الكامل `["invoices"]` مكانت بتلاقي
 * حاجة أبدًا — فالصف اللي السيرفر رجّعه بعد الحفظ مكان بيتكتب في التاريخ اللي الأرصدة بتتجمع منه.
 * وده بالظبط اللي كان بيخلي الرقم يرجع لورا لحظة ما الفاتورة تخرج من الطابور (بلاغ المراجعة،
 * ٢٠ ديسمبر: قايمة العملاء ١٤٠ والصح ٥٤٠، والفواتير ٣/٧٥٠ والصح ٤/٦٠٠).
 */
const LIST_KEYS = ["invoices", "invoices_full", "invoices_recent", "invoices_page", "party_invoices", "invoices_lines_since"] as const;

/** يمرّ على كل نسخة محفوظة من قوايم الفواتير ويطبّق التغيير عليها. */
function eachListCopy(qc: QueryClient, apply: (rows: Invoice[]) => Invoice[]): void {
  for (const name of LIST_KEYS) {
    for (const query of qc.getQueryCache().findAll({ queryKey: [name] })) {
      const rows = query.state.data;
      if (!Array.isArray(rows)) continue;
      qc.setQueryData<Invoice[]>(query.queryKey, apply(rows as Invoice[]));
    }
  }
}

/**
 * Drops a deleted invoice from the lists already on the device, so the screens show the right
 * thing without downloading the history again. The totals the server owns (balances, stock,
 * activity) are refreshed separately by refreshAfterInvoiceChange.
 */
export function forgetInvoice(qc: QueryClient, id: string): void {

  // **حذف فاتورة: صفها يخرج من فهرس الطرف** (٢٧ ديسمبر ٢٠٢٦).
  try {
    const uid = storedUserId();
    if (uid && id) void indexForgetInvoice(uid, id).catch(() => undefined);
  } catch {
    /* الفهرس مش حرج: أسوأ حالة إنه يتبني تاني */
  }  eachListCopy(qc, (rows) => rows.filter((row) => row.id !== id));
  qc.removeQueries({ queryKey: ["invoice", id] });
  qc.removeQueries({ queryKey: ["invoice_returns", id] });
}

/**
 * Puts a saved invoice at the top of the lists already on the device.
 *
 * Without this the screens wait for the history to download again before they show what he just
 * saved: the cached list still holds the old rows, and the invoice looks like it never went in.
 * The row goes into every cached list (and replaces the older copy of itself after an edit), newest
 * first, the same order the server returns.
 */
export function rememberInvoice(qc: QueryClient, invoice: Invoice): void {
  const put = (rows: Invoice[]): Invoice[] => {
    const rest = rows.filter((row) => row.id !== invoice.id);
    return [invoice, ...rest].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  };
  eachListCopy(qc, put);
}

/**
 * **كمية الصنف بتتحرك على الجهاز في نفس لحظة حفظ الفاتورة** (٢٢ ديسمبر ٢٠٢٦، مينا: «فاتورة الشراء
 * أصنافها مش مسمّعة في المخزون»).
 *
 * السيرفر بيعمل الشغل بتاعه (`qty = qty - v_sign * s.q`)، لكن شاشة الفاتورة ما كانتش بتلمس قايمة
 * الأصناف على الجهاز خالص: الكمية تفضل زي ما هي لحد ما القايمة تترجع من السيرفر (فتح شاشة الأصناف
 * أو إعادة تشغيل)، فمينا يشوف صنف اشتراه وكميته صفر.
 *
 * الحساب هنا **بنفس الدالة** اللي بتحسب الفاتورة المعلّقة (`invoiceStockMovements` + `productDeltas`)
 * — مفيش حساب تاني بالتوازي. وأول قراءة من السيرفر بتستبدل القايمة كلها، فمافيش جمع مزدوج.
 */
/** سلسلة كتابة الحركات: كل حركة بتستنى اللي قبلها، فمفيش قراءة-تعديل-كتابة متزامنة. */
let pendingStockWrite: Promise<boolean> = Promise.resolve(true);

/** نفس الحركة، وبترجّع وعد الكتابة — اللي بينادي بيقدر يعرف امتى الحركة ثبتت فعلًا. */
export function applyInvoiceStockToDeviceAsync(qc: QueryClient, invoice: Invoice, items: InvoiceItem[]): Promise<boolean> {
  applyInvoiceStockToDevice(qc, invoice, items);
  return pendingStockWrite;
}

export function applyInvoiceStockToDevice(qc: QueryClient, invoice: Invoice, items: InvoiceItem[]): void {
  /**
   * **نقطة قياس على المسار** (٢٨ ديسمبر ٢٠٢٦، طلب الوالد: «قيس، متخمّنش»). الفاتورة بتتحفظ والمخزون
   * ما بيتحركش، فالسطر ده بيقول: الدالة اتنادت ولا لأ، وبكام بند، وكام واحد منهم معاه `product_id`.
   * بيطبع على الكونسول (البوابة بتقرا الكونسول)، ومفيش أي كتابة بيانات.
   */
  const withProduct = items.filter((it) => !!it.product_id).length;
  stockTrace("apply:call", { invoiceId: invoice.id, type: invoice.invoice_type, items: items.length, withProduct });
  // eslint-disable-next-line no-console
  console.info("[stock] applyInvoiceStockToDevice", {
    invoiceId: invoice.id,
    type: invoice.invoice_type,
    items: items.length,
    withProduct,
  });
  const deltas = productDeltas(invoiceStockMovements(invoice, items));
  applyStockDelta(qc, deltas, invoice.warehouse_id ?? null);
  /**
   * **السجل بيكتب الحركة** (٢٩ ديسمبر ٢٠٢٦، ٤.٢٢): الرقم المخزّن بيتحرك من زمان، والسجل ما كانش
   * بيعرف حاجة عن الفواتير خالص (صفر حركة فاتورة على جهاز مينا من ٧٠٤). الحركة هنا مربوطة بالمستند
   * (`ref_id`) ومفتاحها واحد، فحفظ نفس الفاتورة مرتين ما بيكتبش حركتين.
   */
  const ledgerUid = storedUserId();
  if (ledgerUid) {
    void appendMovements(ledgerUid, movementsForInvoice({ ...invoice, invoice_items: items } as Invoice)).catch(() => undefined);
  }
}

/**
 * **تعديل فاتورة محفوظة: الفرق بس** (٢٢ ديسمبر ٢٠٢٦). الكمية اللي في `products.qty` على الجهاز
 * متضمّنة الفاتورة الأصلية خلاص؛ لو التعديل طبّق الكمية الجديدة كلها، السطر اللي اتغيّر من ٣ لـ٥
 * كان بيزوّد ٥ بدل ٢. الحساب هنا = حركة الجديد ناقص حركة القديم، بنفس دالة الفاتورة.
 */
export function applyInvoiceStockEdit(
  qc: QueryClient,
  before: Invoice,
  beforeItems: InvoiceItem[],
  after: Invoice,
  afterItems: InvoiceItem[],
): void {
  const oldDeltas = productDeltas(invoiceStockMovements(before, beforeItems));
  const newDeltas = productDeltas(invoiceStockMovements(after, afterItems));
  const delta = new Map<string, number>();
  for (const [product, qty] of oldDeltas) delta.set(product, (delta.get(product) ?? 0) - qty);
  for (const [product, qty] of newDeltas) delta.set(product, (delta.get(product) ?? 0) + qty);
  applyStockDelta(qc, delta, after.warehouse_id ?? null);
  /**
   * **التعديل = عكس القديم + حركة الجديد** (٢٩ ديسمبر ٢٠٢٦): مفيش حركة بتتمسح من السجل. الأصل بيفضل
   * مكانه، والعكس بمفتاح `:r` بيشاور عليه، والجديد بمفتاح `:2`.
   */
  const editUid = storedUserId();
  if (editUid) {
    void (async () => {
      const rows = await readMovements(editUid).catch(() => []);
      const oldRef = String(before.id ?? "");
      const at = new Date().toISOString();
      const reversals = rows
        .filter((r) => String(r.ref_id ?? "") === oldRef && !String(r.id).endsWith(":r") && !rows.some((x) => x.reverses === r.id))
        .map((r) => reversalFor(r, at));
      const fresh = movementsForInvoice({ ...after, invoice_items: afterItems } as Invoice).map((r) => ({ ...r, id: `${r.id}:2` }));
      await appendMovements(editUid, [...reversals, ...fresh]).catch(() => undefined);
    })();
  }
}

function applyStockDelta(qc: QueryClient, delta: Map<string, number>, warehouseId: string | null): void {
  if (delta.size === 0) return;
  /**
   * **الرقم المخزّن بيتغيّر، مش الذاكرة بس** (٢٤ ديسمبر ٢٠٢٦، بموافقة مينا).
   *
   * الحساب هنا كان بيعدّل نسخة الاستعلام في الذاكرة، وأول إعادة تحميل ترجّع الرقم القديم — فالصنف
   * يفضل ٢٠ بعد بيع ٢، وشاشة الأصناف تقرا ٢٠ وحركة الصنف تقرا ١٨. بموافقة مينا على
   * `APPLY_STOCK_ON_SAVE` الرقم المخزّن نفسه بيتكتب، والافتتاحي بيفضل زي ما المندوب دخّله.
   */
  /**
   * **قياس المحتوى قبل التطبيق** (٢٨ ديسمبر ٢٠٢٦): مين في الحركة، ومين في الكاش، ومين في الطابور —
   * عشان لو الحركة ضاعت نعرف في أي خطوة بالظبط، مش من قراءة الكود.
   */
  try {
    const cacheRows = qc.getQueryData<Product[]>(["products"]) ?? [];
    const uidForTrace = storedUserId();
    const queuedIds = uidForTrace
      ? readWrites(uidForTrace)
          .filter((w) => w.op === "product")
          .map((w) => String((w as { args?: { id?: string | null } }).args?.id ?? (w as { clientId?: string }).clientId ?? ""))
          .filter(Boolean)
      : [];
    stockTrace("apply:delta", {
      entries: [...delta.entries()].slice(0, 12),
      size: delta.size,
      cacheProducts: cacheRows.length,
      cacheHasDeltaIds: [...delta.keys()].filter((id) => cacheRows.some((p) => p.id === id)).length,
      queueProducts: queuedIds.length,
      queueHasDeltaIds: [...delta.keys()].filter((id) => queuedIds.includes(id)).length,
    });
    // eslint-disable-next-line no-console
    console.info("[stock] delta", {
      entries: [...delta.entries()],
      cacheProducts: cacheRows.length,
      cacheHasDeltaIds: [...delta.keys()].filter((id) => cacheRows.some((p) => p.id === id)).length,
      queueProducts: queuedIds.length,
      queueHasDeltaIds: [...delta.keys()].filter((id) => queuedIds.includes(id)).length,
    });
  } catch {
    // القياس ما يوقفش الحفظ أبدًا.
  }
  const applied = new Map<string, number>();
  qc.setQueriesData<Product[]>({ queryKey: ["products"] }, (rows) => {
    if (!Array.isArray(rows)) return rows;
    let touched = false;
    const next = rows.map((p) => {
      const change = delta.get(p.id);
      if (!change) return p;
      touched = true;
      /**
       * **الكمية الغائبة صفر، مش NaN** (٢٨ ديسمبر ٢٠٢٦، بلاغ وكيل Play: الصنف بيتكتب بكمية NaN).
       *
       * `Number(p.qty)` على صف بلا `qty` = `NaN`، و`NaN + change` = `NaN`، فالرقم اللي بيتكتب في
       * الصنف (وفي الطابور) بيبقى `NaN` — وبعدها شاشة تعديل الصنف بتعرضه «NaN». الحساب بيبدأ من
       * صفر لما الرقم مش موجود، والرقم الغائب ما بيتحوّلش لرقم في السكوت.
       */
      const base = Number.isFinite(Number(p.qty)) ? Number(p.qty) : 0;
      const qty = Math.round((base + change) * 1000) / 1000;
      applied.set(p.id, qty);
      return { ...p, qty };
    });
    return touched ? next : rows;
  });
  /**
   * **الكتابة بتمشي في نفس السكة اللي شاشة الأصناف بتكتب فيها** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع).
   *
   * `rememberLocalProductQtys` بتكتب مدخل `products` في الميرور — والصنف في الوضع المحلي عايش في
   * طابور الكتابة (`owrites-v1`) مش في الميرور، فالحفظ كان بيعدّل الذاكرة وخلاص: مفيش ولا عملية
   * `product` بتتكتب، والرقم يفضل ٢٠. السكة اللي بتشتغل فعلًا هي `writeOrQueue({op:"product"})`
   * بنفس شكل شاشة الأصناف (`payload` + `qtyBefore`)، فالصف بيدخل الطابور ويتكتب على السيرفر بعدها.
   */
  if (APPLY_STOCK_ON_SAVE && (applied.size > 0 || delta.size > 0)) {
    const uid = storedUserId();
    if (uid) {
      const rows = qc.getQueryData<Product[]>(["products"]) ?? [];
      const byId = new Map(rows.map((p) => [p.id, p] as const));
      /**
       * **كل صنف في الحركة لازم ينتج كتابة دائمة** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على `815dc4bc`:
       * `apply:delta {entries:8, cacheHasDeltaIds:8, queueHasDeltaIds:1}` — واللي ثبت في
       * `products.qty` بعد إعادة تحميل **صف واحد من ٨**. وفي البيع: الصنف مش في الطابور فما اتكتبش
       * حاجة خالص).
       *
       * السبب: الحلقة كانت بتكتب `writeOrQueue` **لكل صنف على حدة** — ٨ نداءات متوازية، كل واحد
       * بيقرا قايمة الأصناف ويحط صفه ويكتبها. قراءة-تعديل-كتابة متزامنة على نفس المدخل ⇒ آخر كاتب
       * بيمسح شغل اللي قبله، فصف واحد بس بينجو.
       *
       * الحل: **كتابة واحدة مجمّعة** لكل الأصناف اللي في قايمة الجهاز (`rememberLocalProductQtys`
       * بتقرا مرة وتكتب مرة)، وبعدها — بالتسلسل — الأصناف اللي لسه في الطابور بس.
       */
      const queuedProducts = new Map(
        readWrites(uid)
          .filter((w): w is Extract<typeof w, { op: "product" }> => w.op === "product")
          .map((w) => [String(w.args.id ?? w.clientId ?? ""), w.args.payload] as const)
          .filter(([id]) => !!id),
      );
      /**
       * **الرقم الجديد بيتقفل مرة واحدة، من `applied`** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: ٣ أصناف × ٢
       * طلعت **٤** في التخزين — والنداء مرة واحدة، فالتضاعف من الحساب نفسه).
       *
       * السبب: `qc.setQueriesData` فوق **حدّث الكاش خلاص** (0 ← 2)، وبعدها الحلقة كانت بتقرا
       * `row.qty` من نفس الكاش وتحسب `qty + change` تاني ⇒ 2 + 2 = **4**. الحركة بتتحسب مرة واحدة
       * في `applied` (اللي هو أصلاً `base + change`)، والكتابة بتاخد الرقم ده **بالتعيين** مش
       * بالإضافة.
       *
       * والصنف اللي مش في الكاش (بيتعمل من بنود الفاتورة نفسها): بياخد كميته من صف الطابور + الحركة
       * مرة واحدة.
       */
      const batch = new Map<string, number>();
      const queueOnly: Array<{ id: string; qty: number; before: number; payload: Record<string, unknown> }> = [];
      for (const [id, qty] of applied) batch.set(id, qty);
      for (const [id, change] of delta) {
        if (applied.has(id)) continue;
        const queued = queuedProducts.get(id);
        if (!queued) continue;
        const current = Number((queued as { qty?: unknown }).qty);
        const base = Number.isFinite(current) ? current : 0;
        queueOnly.push({ id, qty: Math.round((base + change) * 1000) / 1000, before: base, payload: queued as Record<string, unknown> });
      }
      /**
       * **الكتابة المجمّعة بتتحقق بعدها** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: ٨ أصناف اتكتبوا، وبعد
       * إعادة تحميل واحد رجع **صفر**). `rememberLocalProductQtys` بترمي **الدفعة كلها** لو صنف واحد
       * مش في قايمة الجهاز، وبترجع من غير ما تقول مين اللي ما اتكتبش. فبعد الدفعة بنقرا القايمة
       * تاني، وأي صنف لسه على كميته القديمة بيتكتب **لوحده** بالتسلسل.
       */
      /**
       * **الصنف اللي مش في الكاش ولا في الطابور بيتقرا من قايمة الجهاز** (٢٨ ديسمبر ٢٠٢٦، بوابة:
       * «النجمة رنجة» تخزينه فضل **٠** — الصنف مش في كاش الأصناف ولا في الطابور، فالحلقة كانت
       * بتتخطاه، وحركة الفاتورة تضيع عليه).
       *
       * القاعدة: الحركة بتوصل للصنف في أي مكان هو موجود فيه — الكاش، الطابور، أو قايمة الجهاز.
       */
      const writeAll = async (): Promise<boolean> => {
        /**
         * **كل صنف في الحركة بيتسجل، قبل أي تخطي** (٢٨ ديسمبر ٢٠٢٦: «النجمة رنجة» فضلت صفر و
         * `apply:product-missing` ما اتناداتش — يعني النقطة كانت بعد مسار التخطي). السطر ده بيتكتب
         * لأول ما الدالة تبدأ: المعرّف، الحركة، وفي أي مكان اتلاقى (كاش / طابور / قايمة الجهاز).
         */
        const deviceNow = await readSavedEntryNamed<Product[]>(uid, "products").catch(() => undefined);
        const deviceRows = Array.isArray(deviceNow?.data) ? (deviceNow!.data as Product[]) : [];
        stockTrace("apply:write-start", {
          delta: [...delta.entries()].slice(0, 12),
          inCache: [...delta.keys()].filter((id) => applied.has(id)).length,
          inQueue: [...delta.keys()].filter((id) => queuedProducts.has(id)).length,
          inDevice: [...delta.keys()].filter((id) => deviceRows.some((p) => String(p.id) === id)).length,
        });
        // الأصناف اللي مش في الكاش ولا في الطابور: بنقراها من قايمة الجهاز ونحسبها مرة واحدة.
        for (const [id, change] of delta) {
          if (applied.has(id) || batch.has(id) || queueOnly.some((q) => q.id === id)) continue;
          const entry = await readSavedEntryNamed<Product[]>(uid, "products").catch(() => undefined);
          const rowsNow = Array.isArray(entry?.data) ? (entry!.data as Product[]) : [];
          const hit = rowsNow.find((p) => String(p.id) === id);
          if (!hit) {
            /**
             * **الصنف اللي ما اتلاقاش في أي مكان بيتسجل بسببه** (٢٨ ديسمبر ٢٠٢٦، «النجمة رنجة»
             * فضلت صفر): بدل ما يتخطى في السكوت، السجل بيقول إنه مش في الكاش ولا الطابور ولا
             * قايمة الجهاز — والحركة محفوظة في المستند، فالعرض بيحسبها منه.
             */
            stockTrace("apply:product-missing", { productId: id, change, cache: byId.has(id), queue: queuedProducts.has(id) });
            continue;
          }
          const current = Number((hit as { qty?: unknown }).qty);
          const base = Number.isFinite(current) ? current : 0;
          batch.set(id, Math.round((base + change) * 1000) / 1000);
        }
        if (batch.size > 0) {
          const { rememberLocalProductQtys } = await import("./local-products");
          await rememberLocalProductQtys(uid, batch).catch(() => undefined);
          const after = await readSavedEntryNamed<Product[]>(uid, "products").catch(() => undefined);
          const rowsNow = Array.isArray(after?.data) ? (after!.data as Product[]) : [];
          const now = new Map(rowsNow.map((p) => [String(p.id), Number((p as { qty?: unknown }).qty)] as const));
          for (const [id, want] of batch) {
            const got = now.get(id);
            if (Number.isFinite(got) && Math.abs(Number(got) - want) < 0.001) continue;
            const row = byId.get(id);
            if (!row) continue;
            const { id: _id, created_at: _created, ...payload } = row as unknown as Record<string, unknown> & { id: string; created_at?: string };
            await writeOrQueue({
              op: "product",
              args: { id, payload: { ...payload, qty: want } as never, qtyBefore: Number.isFinite(Number(got)) ? Number(got) : 0 },
            }).catch(() => undefined);
          }
        }
        // بالتسلسل: نفس سبب التجميع — كل كتابة بتقرا اللي قبلها.
        for (const item of queueOnly) {
          await writeOrQueue({
            op: "product",
            args: { id: item.id, payload: { ...item.payload, qty: item.qty } as never, qtyBefore: item.before },
          }).catch(() => undefined);
        }
        const afterWrite = await readSavedEntryNamed<Product[]>(uid, "products").catch(() => undefined);
        const afterRows = Array.isArray(afterWrite?.data) ? (afterWrite!.data as Product[]) : [];
        const afterMap = new Map(afterRows.map((p) => [String(p.id), Number((p as { qty?: unknown }).qty)] as const));
        /**
         * **النتيجة بترجع، والعلامة ما تتكتبش إلا لو الحركة ثبتت** (٢٨ ديسمبر ٢٠٢٦): تعليم
         * `stock_applied` على فاتورة حركتها ما اتكتبتش كان بيخلي العرض يستبعد المستند من غير ما
         * يضيف الرقم في `qty` — فالبيع ١٢٤ فضل ١٢٤. النتيجة هنا بتقول: كل صنف في الحركة على القيمة
         * الجديدة فعلًا؟
         */
        /**
         * **مفيش مكان فيه رقم قديم للصنف بعد الكتابة** (٢٨ ديسمبر ٢٠٢٦، بوابة: التخزين بقى ٢، وبعد
         * إعادة تحميل رجع **٠**). الإقلاع بيعيد بناء قايمة الأصناف من **الطابور** (`owrites-v1`)،
         * وصف الصنف في الطابور لسه شايل `qty: 0` — فالطابور بيمسح القيمة المحفوظة.
         *
         * القاعدة: بعد أي كتابة ناجحة، الطابور بيتحدّث بنفس الرقم. يا يتحدّث، يا يتشال — مش يفضل
         * شايل رقم قديم.
         */
        for (const [id, qty] of batch) {
          const queuedPayload = queuedProducts.get(id);
          const got = afterMap.get(id);
          const value = Number.isFinite(Number(got)) ? Number(got) : qty;
          if (!queuedPayload) continue;
          try {
            const { replaceQueuedProduct } = await import("./write-queue");
            replaceQueuedProduct(uid, id, { ...queuedPayload, qty: value } as never);
          } catch {
            // الطابور مش متاح: الصف بيتصحح في الإقلاع من المخزّن.
          }
        }
        const landed = [...delta.keys()].every((id) => {
          const want = batch.get(id) ?? queueOnly.find((q) => q.id === id)?.qty;
          if (want === undefined) return false;
          const got = afterMap.get(id);
          return Number.isFinite(Number(got)) && Math.abs(Number(got) - Number(want)) < 0.001;
        });
        stockTrace("apply:written", {
          batched: batch.size,
          queued: queueOnly.length,
          landed,
          after: [...delta.keys()].slice(0, 12).map((id) => [id, afterMap.get(id) ?? null]),
        });
        return landed;
      };
      pendingStockWrite = pendingStockWrite.then(writeAll, writeAll).catch(() => false);
    }
  }
  // ونفس الحركة على صفوف المخزن اللي الشاشة بتعرضها، لو كانت محمّلة.
  qc.setQueriesData<ProductStock[]>({ queryKey: ["product_stock"] }, (rows) => {
    if (!Array.isArray(rows)) return rows;
    let touched = false;
    const next = rows.map((r) => {
      if ((r.warehouse_id ?? null) !== warehouseId) return r;
      const change = delta.get(r.product_id);
      if (!change) return r;
      touched = true;
      return { ...r, qty: Number(r.qty) + change };
    });
    return touched ? next : rows;
  });
}

/**
 * **سعر الشراء في كارت الصنف بيتحدّث مع فاتورة الشراء** (٢٢ ديسمبر ٢٠٢٦، مينا: «اشتريت بـ٥٥٠، فسعر
 * الشراء اللي في الصنف يبقى ٥٥٠ لوحده»).
 *
 * السيرفر بيعمل ده أصلًا (`_write_invoice_items` في ميجريشن `20261219114000` بتكتب
 * `products.cost_price` من أحدث فاتورة شراء)، لكن قايمة الأصناف على الجهاز كانت بتفضل بالتكلفة
 * القديمة لحد ما تترجع من السيرفر — نفس نمط الكمية والرصيد.
 *
 * **سعر الشراء بس**: سعر البيع ما بيتلمسش، والفواتير القديمة تكلفتها مثبتة على سطرها.
 * والتعديل ما بيلمسش الكارت من هنا: السيرفر عنده شرط «أحدث فاتورة شراء للصنف»، والجهاز ما يعرفوش.
 */
export function applyPurchaseCostToDevice(qc: QueryClient, invoice: Invoice, items: InvoiceItem[]): void {
  if (invoice.invoice_type !== "purchase") return;
  const costs = new Map<string, number>();
  for (const it of items) {
    if (!it.product_id) continue;
    const price = Number(it.price);
    if (!(price > 0)) continue;
    const factor = Number(it.unit_factor) || 1;
    const disc = Math.min(Math.max(Number(it.discount) || 0, 0), 100);
    // نفس حساب `lastSupplierPurchasePrices`: خصم السطر جزء من التكلفة، والسعر لكل وحدة أساس.
    costs.set(it.product_id, Math.round(((price * (1 - disc / 100)) / factor) * 10000) / 10000);
  }
  if (costs.size === 0) return;
  qc.setQueriesData<Product[]>({ queryKey: ["products"] }, (rows) => {
    if (!Array.isArray(rows)) return rows;
    let touched = false;
    const next = rows.map((p) => {
      const cost = costs.get(p.id);
      if (cost === undefined || Number(p.cost_price) === cost) return p;
      touched = true;
      // سعر البيع زي ما هو — التكلفة بس.
      return { ...p, cost_price: cost };
    });
    return touched ? next : rows;
  });
}

/**
 * **السند اللي اتكتب للتوّ بيدخل قايمة السندات فورًا** (٢٢ ديسمبر ٢٠٢٦، مينا: «سند قبض ٤٠٠ على رصيد
 * ٤٠٠ والرصيد لسه ٤٠٠ لحد ما قفلت البرنامج وفتحته»).
 *
 * رصيد الطرف على الشاشة بيتحسب من المستندات اللي على الجهاز (`partyBalanceMapOf`) — مش من رقم
 * السيرفر. السند كان بيتحفظ، والإبطال/القراءة الجديدة بتحصل في الخلفية؛ الشاشة اللي بتعرض الرصيد
 * كانت بتقرا القايمة القديمة (من غير السند) لحد ما تفتح تاني، فالرقم يفضل زي ما هو.
 *
 * الدالة دي بتحط الصف في مكانه في القايمة في نفس اللحظة، فالمجموع يتغيّر معاه.
 */
export function rememberPayment(qc: QueryClient, payment: Payment, partyId?: string | null): void {
  const put = (rows: Payment[]): Payment[] => {
    const rest = rows.filter((row) => row?.id !== payment.id);
    return [payment, ...rest].sort((a, b) =>
      (a.created_at ?? "") < (b.created_at ?? "") ? 1 : (a.created_at ?? "") > (b.created_at ?? "") ? -1 : 0,
    );
  };
  qc.setQueryData<Payment[]>(["payments"], (rows) => (rows ? put(rows) : rows));
  if (partyId) {
    qc.setQueriesData<Payment[]>({ queryKey: ["party_payments", partyId] }, (rows) => (rows ? put(rows) : rows));
  }
}

/**
 * Puts the row the server returned for an edit where every screen and the copy on the device read
 * from, at once.
 *
 * The edit leaves the queue the moment it reaches the server, and from that moment the invoice
 * screen answers from the copy the device saved - which still holds the value from before the
 * edit. The list refetch that follows does not repair it either: the invoice query answers from
 * the device first, so the old row comes back and is written down again, and the wrong number is
 * what every later screen shows. The row the server returned is the one that has to be written.
 */
const MISSING_COPY_KEY = (userId: string) => `missing-copy-v1:${userId}`;

/**
 * فاتورة اتحفظت على السيرفر ونسختها ما اتكتبتش على الجهاز: بتختفي أوفلاين من غير ما حد يعرف.
 * الشارة على شاشة الفواتير هي الفرق بين «الفاتورة اختفت» و«موجودة بس محتاجة نت». (٢٠ ديسمبر ٢٠٢٦)
 */
export function noteMissingDeviceCopy(userId: string, id: string): void {
  if (!userId || !id || typeof localStorage === "undefined") return;
  try {
    const now = readMissingDeviceCopies(userId);
    if (now.includes(id)) return;
    localStorage.setItem(MISSING_COPY_KEY(userId), JSON.stringify([id, ...now].slice(0, 50)));
    if (typeof window !== "undefined") window.dispatchEvent(new Event("missing-copy-change"));
  } catch {
    // مساحة مش متاحة: الشارة بتفشل في السكوت، والفاتورة على السيرفر زي ما هي.
  }
}

export function readMissingDeviceCopies(userId: string): string[] {
  if (!userId || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(MISSING_COPY_KEY(userId));
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function clearMissingDeviceCopy(userId: string, id: string): void {
  if (!userId || !id || typeof localStorage === "undefined") return;
  try {
    const now = readMissingDeviceCopies(userId);
    if (!now.includes(id)) return;
    localStorage.setItem(MISSING_COPY_KEY(userId), JSON.stringify(now.filter((x) => x !== id)));
    if (typeof window !== "undefined") window.dispatchEvent(new Event("missing-copy-change"));
  } catch {
    // مش مشكلة: الشارة بتفضل ظاهرة لحد ما تتنضف لوحدها.
  }
}

/**
 * **المستند بيتأكد قبل الخروج من الحفظ** (٢٨ ديسمبر ٢٠٢٦، مينا: فاتورة اتعملت النهاردة على تليفونه
 * وطلعت «بنود الفاتورة مش على الجهاز»).
 *
 * الحفظ بيكتب الرأس في الطابور والقايمة، ونسخة الجهاز (`invoice:<id>`) بتتكتب في خطوة بعدها. لو
 * استثناء أو وقوع حصل بعد الكتابة وقبل الخطوة دي، الفاتورة تفضل **رأس بلا بنود** للأبد — والقايمة
 * بتعرضها والفاتورة نفسها ما بتفتحش.
 *
 * الدالة دي آخر حارس: بتقرا المستند، ولو مش موجود أو بنوده أقل من اللي اتحفظت، بتكتبه ببنوده.
 * بترجّع `true` لما تكتب (أو تصلّح) و`false` لما تلاقيه سليم.
 */
export async function ensureInvoiceDocument(
  userId: string,
  invoice: Invoice,
  lines: InvoiceItem[],
): Promise<boolean> {
  if (!userId || !invoice?.id) return false;
  const want = Array.isArray(lines) ? lines : [];
  const stored = (await readOfflineEntry<Invoice>(`invoice:${invoice.id}`, userId).catch(() => undefined)) as
    | { invoice_items?: unknown[] }
    | undefined;
  const have = Array.isArray(stored?.invoice_items) ? (stored!.invoice_items as unknown[]).length : 0;
  if (stored && have >= want.length && have > 0) return false;
  /**
   * **«صلّحته» بعد ما يتأكد** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد). الكتابة كانت بلا تحقق والرجوع `true`
   * ثابت — يعني لو الكتابة فشلت (نفس فشل `entriesPut` اللي ضيّع مستند 16729) الدالة تقول «اتصلحت»
   * والمستند لسه مش موجود، واللي بينادي (`new-invoice.tsx`) يطمّن المستخدم على باطل.
   */
  /**
   * **مسار الترميم ما بيكتبش رأس الفاتورة** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: L-CR-16729 رجع
   * «نقدي · مدفوع ٦٬٨٨٧» في الرأس بعد ما كان «آجل · مدفوع ٠» في المستند).
   *
   * الكتابة كانت `{ ...invoice, invoice_items: want }` — الرأس جاي من اللي بينادي (صف القايمة)، فلو
   * الصف ده أقدم أو مختلف، الترميم **بيقلب نوع الفاتورة ومدفوعها** وهو بيصلّح البنود. القاعدة:
   * الترميم بيكتب **البنود بس**؛ لو فيه مستند على الجهاز، رأسه هو اللي يفضل. الرأس بيتغيّر من فعل
   * المستخدم (الحفظ) بس.
   */
  const header = (stored ?? invoice) as Invoice;
  const written = await writeOfflineEntryVerified(userId, `invoice:${invoice.id}`, {
    data: { ...header, invoice_items: want } as Invoice,
    savedAt: Date.now(),
  }).catch(() => false);
  if (!written) {
    noteMirrorEvent({ name: `invoice:${invoice.id}`, reason: "threw", detail: "ensureInvoiceDocument write did not land" });
  }
  return written;
}

export async function adoptSavedInvoice(
  qc: QueryClient,
  userId: string,
  saved: Invoice,
  items?: InvoiceItem[],
): Promise<void> {
  const id = saved.id;
  if (!id) return;
  // The row that comes back from an edit carries the invoice, not its lines: the lines it was sent
  // with are the ones it now has, and without them the screen would open an invoice with no items.
  const stored = await readOfflineEntry<Invoice>(`invoice:${id}`, userId);
  const lines = saved.invoice_items ?? (items && items.length > 0 ? items : stored?.invoice_items) ?? [];
  const row = { ...saved, invoice_items: lines } as Invoice;
  qc.setQueryData(["invoice", id], row);
  rememberInvoice(qc, row);
  /**
   * **«اتحفظ» بعد ما نتأكد** (٢٦ ديسمبر ٢٠٢٦): التعديل كان بيقول «اتحفظ» والفاتورة ترجع مش متعدلة،
   * لأن اللي اتكتب ما كانش بيتقرا تاني. بنكتب، بنقرا، وبنقارن — ولو مش متطابق بنرمي خطأ عشان
   * الشاشة تقول الحقيقة بدل ما تطمّن.
   */
  const stamp = Date.now();
  const written = await writeOfflineEntryVerified(userId, `invoice:${id}`, { data: row, savedAt: stamp });
  if (!written) throw new Error("الفاتورة ما اتكتبتش على الجهاز — الحفظ ما تمّش");
  // النسخة اتكتبت: الفاتورة مش ناقصة على الجهاز تاني.
  clearMissingDeviceCopy(userId, id);
}

/**
 * الفاتورة اتكتبت على الجهاز: لازم تبان في كشف الطرف كمان، مش في قايمة الفواتير بس.
 *
 * `rememberInvoice` بتحدّث الكاش اللي على الشاشة. الكشف بيقرا من نسخة محفوظة اسمها
 * `party_invoices:<id>`، ومحدش كان بيكتب فيها غير الرد الشبكي — ففاتورة اتحفظت أوفلاين كانت
 * موجودة في `invoices` وغايبة عن كشف العميل تمامًا («لا توجد حركات»). نفس قاعدة السندات: ما
 * نصنعش كشف من صف واحد، بنحدّث نسخة موجودة بس.
 */
/**
 * **قوايم الجهاز بتتكتب بعد الحفظ، مش جواه** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠: «بدوس حفظ معلق وتجميد»).
 *
 * الدالة دي كانت بتقرا وتكتب خمس قوايم كاملة على التوالي: `party_invoices:<id>` و`invoices`
 * و`invoices_full` و`invoices_page` و`invoices_recent`. على جهاز فيه ١٠٨٣٧ فاتورة (٤.٦ ميجا نص)
 * القياس كان **٣٠٢ مللي**، و`route.tsx` بينتظرها بـ`await` في مسار «حفظ التعديل» و«حفظ الدفع» —
 * فالحفظ يقف. والقياس على نفس الجهاز: كتابة قايمة واحدة ١٣٢ مللي، و`markOfflineStale` بتقرا
 * النسخة كلها.
 *
 * دلوقتي: الحفظ بيرجع فورًا، والقوايم بتتجمّع (صف واحد لكل فاتورة مهما اتحفظت مرات) وبتتكتب
 * بعدين في الخلفية، قايمة واحدة بين كل `yieldToUi` عشان الواجهة تتنفس. الفاتورة نفسها مكتوبة
 * على الجهاز من `adoptSavedInvoice` (مفتاح `invoice:<id>`) — يعني مفيش صف بيضيع لو التطبيق اتقفل.
 */
/**
 * «آخر المستندات المحفوظة على الجهاز»: رؤوس بس، ٣٠٠ صف، بلا سكوب.
 *
 * الاسم مقصود **من غير سكوب**: `scopeKey()` بيتغيّر لما الدور يتعرف (owner/manager/self) أو لما
 * الشركة تتبدّل، والقوايم المكتوبة بالسكوب القديم بتختفي من القراءة بعد التبديل. ده اللي خلّى
 * فاتورة محفوظة تبان بعد ريلود وتختفي بعد دقيقتين على جهاز مينا (٢٩ ديسمبر ٢٠٢٦).
 */
export const RECENT_SAVES = "invoices_saved";
const RECENT_SAVES_LIMIT = 300;

async function rememberSavedRow(userId: string, row: Invoice): Promise<void> {
  if (!userId || !row?.id) return;
  const previous = (await readOfflineEntry<Invoice[]>(RECENT_SAVES, userId).catch(() => undefined)) ?? [];
  const rest = (Array.isArray(previous) ? previous : []).filter((r) => String(r?.id ?? "") !== String(row.id));
  const header = { ...row, invoice_items: [] } as unknown as Invoice;
  const next = [header, ...rest].slice(0, RECENT_SAVES_LIMIT);
  const written = await writeOfflineEntryVerified(userId, RECENT_SAVES, { data: next, savedAt: Date.now() } as never).catch(
    () => false,
  );
  if (!written) throw new Error("آخر المحفوظ ما اتكتبش على الجهاز");
}

export async function rememberLocalInvoice(userId: string, row: Invoice): Promise<void> {
  if (!userId || !row?.id) return;
  /**
   * **مفيش صف مستند بلا بنود** (٢٧ ديسمبر ٢٠٢٦): نفس الحارس اللي في `enqueueInvoice`، عند نقطة
   * كتابة نسخة الجهاز كمان. الصف اللي إجماليه > ٠ وبنوده فاضية بيترفض بدل ما يتكتب ناقص.
   * (الاستثناء الوحيد: صف جاي من السيرفر بلا بنود ومفيش بنود محفوظة — الحفظ المحلي بيسيب الموجود
   * زي ما هو، فالحارس بيقيس الناتج النهائي مش الصف الجاي.)
   */
  const incoming = ((row as { invoice_items?: unknown[] }).invoice_items ?? []) as unknown[];
  let keptForHeader: unknown[] = incoming;
  if (incoming.length === 0) {
    const stored = (await readOfflineEntry<Invoice>(`invoice:${row.id}`, userId).catch(() => undefined)) as
      | { invoice_items?: unknown[] }
      | undefined;
    keptForHeader = Array.isArray(stored?.invoice_items) ? stored!.invoice_items! : [];
    /**
     * **صف المستند بيتكتب حتى لو الفاتورة مالهاش بنود** (٢٩ ديسمبر ٢٠٢٦).
     *
     * الحارس القديم كان بيرفض الكتابة كلها (`InvoiceWithoutItemsError`)، فالفاتورة اللي مالهاش بنود
     * ما كانش ليها `invoice:<id>` خالص: موجودة في القايمة ورصيدها محسوب، ومش بتفتح. قياس البوابة
     * على نسخة مينا: ٣٧٦ فاتورة بلا صف مستند، وهم بالحرف اللي مالهاش بنود — وواحدة منهم
     * (`L-CR-16729`) فتحت صفحة فاضية تمامًا.
     *
     * الرفض وقت **الحفظ** فضل زي ما هو (`assertInvoiceHasItems` في `enqueueInvoice`): فاتورة بتتحفظ
     * بإجمالي وبلا بنود = سطر ضايع، وممنوع تتكتب كأنها سليمة. اللي بيتغيّر هنا بس: الصف اللي جايب
     * رأس بلا بنود **بيتكتب كرأس**، فالشاشة تفتح وتقول «الفاتورة دي مالهاش بنود» بدل ما تفضل فاضية.
     */
    if (keptForHeader.length === 0 && Number(row.total) > 0) {
      noteMirrorEvent({ name: `invoice:${row.id}`, reason: "header-only", detail: "the invoice has no lines; the header is written so it opens" });
    }
  }
  /**
   * **نسخة الفاتورة نفسها تتكتب هنا كمان** (٢٥ ديسمبر ٢٥ ٢٠٢٦، قياس المراجع: عدد مفاتيح
   * `…|invoice:<id>` للشركة الحالية **صفر** ⇒ صفحة الفاتورة تقول «مش موجودة على الجهاز»).
   *
   * `invoice:<id>` كان بيتكتب من `adoptSavedInvoice` بس، وهي بتتنادى في مسار رد السيرفر. في الوضع
   * المحلي مفيش رد، فالمفتاح عمره ما اتكتب. القوايم كانت بتتكتب (عشان كده الفاتورة تبان في
   * القايمة) والفاتورة نفسها لأ. الكتابة هنا سريعة: صف واحد بمفتاحه.
   */
  // نفس الحكاية: الصف اللي بيتكتب على الجهاز لازم يكون له مالك.
  const owned = { ...row, created_by: (row as { created_by?: string | null }).created_by ?? userId } as Invoice;
  row = owned;
  const key = `invoice:${row.id}`;
  const already = await readOfflineEntry<Invoice>(key, userId).catch(() => undefined);
  /**
   * **الصف الجاي بلا بنود ما يمسحش بنود الجهاز** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع: ٣٤٦ فاتورة بلا بنود
   * ٣:١٥ ص، و٤٠٩ الساعة ٧:٣٢ م — ٦٧ فاتورة جديدة بلا بنود في نفس اليوم).
   *
   * السبب: بعد ما الفاتورة تتبعت، `route.tsx` بتنادي `adoptSavedInvoice(saved, items)` اللي بتكتب
   * المستند **ببنوده**، وبعدها بتنادي `rememberLocalInvoice(user.id, saved)` — و`saved` ده صف
   * السيرفر اللي رجع، **بلا `invoice_items`**. الكتابة التانية كانت بتغطي على الأولى، والفاتورة تفضل
   * على الجهاز بلا بنود للأبد. القاعدة هنا: الصف اللي بلا بنود **ما يمسحش** بنود محفوظة على الجهاز.
   */
  const incomingLines = ((row as { invoice_items?: unknown[] }).invoice_items ?? []) as InvoiceItem[];
  const keptLines = incomingLines.length > 0 ? incomingLines : (((already as { invoice_items?: InvoiceItem[] })?.invoice_items ?? []) as InvoiceItem[]);
  if (keptLines.length > 0) row = { ...row, invoice_items: keptLines } as Invoice;
  if (!already || JSON.stringify(already) !== JSON.stringify(row)) {
    /**
     * **كتابة المستند ما بتفشلش في السكات** (٢٨ ديسمبر ٢٠٢٦). القياس على الفاتورة 16729: الطابور
     * فيه ٨٠٤ كتابة ومفيش فاتورة، و`invoice:<id>` مش موجود، وصف الفاتورة موجود في القايمة بلا بنود.
     *
     * السبب: الكتابة كانت `.catch(() => undefined)`، و`writeOfflineEntryOnly` نفسها بترجع في سكوت
     * لما `entriesPut` يفشل (`offline-cache.ts:1153-1156`: `console.warn` و`return`). فـ
     * `rememberLocalInvoice` كانت بترجع «نجحت»، و`applyQueuedLocally` كانت بتشيل الصف من الطابور
     * (`local-queue-compact.ts:105`) والمستند عمره ما اتكتب.
     *
     * القاعدة: الكتابة بتتأكد بالقراءة (`writeOfflineEntryVerified`)، ولو ما ثبتتش بنرمي — الصف
     * يفضل في الطابور، والشاشة تقول إن الحفظ ما تمّش.
     */
    const written = await writeOfflineEntryVerified(userId, key, { data: row, savedAt: Date.now() }).catch(() => false);
    if (!written) throw new InvoiceWriteFailedError(row.id);
  }
  // **الفهرس بيتحدّث مع الحفظ** (٢٧ ديسمبر ٢٠٢٦): صف معرّفات بس، والقراءة الأولى هي اللي بتبنيه.
  /**
   * **الفهرس بيتكتب قبل الرجوع، مش بعده** (٢٧ ديسمبر ٢٠٢٦، الوالد: «صف القايمة يتكتب في نفس لحظة
   * حفظ المستند، مش في طابور خلفي»).
   *
   * `readInvoiceDocuments` — اللي `invoicesForScreen` بتقرا منه المستندات — بيقرا من الفهرس ده.
   * والكتابة كانت `void … .catch()`، فبين الحفظ والقراءة كان فيه نافذة: المستند مكتوب والفهرس لأ،
   * والقايمة والتقرير والمخزون مش شايفين الفاتورة (وده اللي طلع تقرير ٢٦ ديسمبر أصفار على جهاز
   * مينا). الفهرس صف معرّفات صغير، فانتظاره رخيص — والكتابة الثقيلة (القوايم، ٧٤ ميجا) تفضل مؤجّلة.
   */
  /**
   * **الفهرس ما بيسقطش في السكات** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد تفكيك البرنامج المرجعي: «صفر
   * `onError` — الاستثناء بيطلع»). من غير الفهرس الفاتورة مش في القوايم ولا في التقرير، فهو أهم من
   * الصف. الكتابة كانت `.catch(() => undefined)`، فالفشل يعدّي والشاشة تقول «اتحفظت».
   *
   * الترتيب: محاولة، محاولة تانية، وبعدها إصلاح المستند (`ensureInvoiceDocument`)، ولو لسه مش
   * مكتوب نرمي — الصف يفضل في الطابور والشاشة تقول الحقيقة.
   */
  let indexed = true;
  try {
    await indexRememberInvoice(userId, row);
  } catch (e) {
    indexed = false;
    noteMirrorEvent({ name: `index:${row.id}`, reason: "threw", detail: String((e as Error)?.message ?? e) });
  }
  if (!indexed) {
    try {
      await indexRememberInvoice(userId, row);
      indexed = true;
    } catch {
      indexed = false;
    }
  }
  if (!indexed) {
    const repaired = await ensureInvoiceDocument(userId, row, keptLines).catch(() => false);
    if (!repaired) throw new InvoiceWriteFailedError(row.id);
  }
  /**
   * **صف في «آخر المحفوظ» في نفس اللحظة** (٢٩ ديسمبر ٢٠٢٦): القوايم الكبيرة بتتكتب بعد ١٫٥ ثانية في
   * الخلفية، وبتفشل في السكات لو التخزين اتملى أو الدور اتغيّر. القايمة الصغيرة دي (٣٠٠ رأس، بلا
   * بنود وبلا سكوب) بتتكتب **قبل** ما الحفظ يرجع، فالقايمة تقراها مع الأربع أسماء الكبيرة وتلاقي
   * الفاتورة اللي اتسجلت توها — على طول، وبعد أي ريلود.
   */
  await rememberSavedRow(userId, row).catch((e) => {
    noteMirrorEvent({ name: RECENT_SAVES, reason: "threw", detail: String((e as Error)?.message ?? e) });
  });
  const queued = pendingListRows.get(userId) ?? new Map<string, Invoice>();
  queued.set(row.id, row);
  pendingListRows.set(userId, queued);
  scheduleListFlush();
}


/** نطاق الصفحة زي ما `scopeKey()` بتحسبه — نفس القيمة، محسوبة هنا لتجنّب الاعتماد الدائري. */
function invoicePageScope(): string {
  try {
    const userId = storedUserId();
    if (!userId) return "none";
    const role = roleOnDevice(userId);
    if (role === "owner" || role === "manager") return role;
    return "self";
  } catch {
    return "none";
  }
}

/** الصفوف المستنية تتكتب في قوايم الجهاز، مستخدم ← معرّف الفاتورة ← الصف. */
const pendingListRows = new Map<string, Map<string, Invoice>>();
/** صفوف لسه مستنية تتكتب في قوايم الجهاز — للتشخيص والاختبار. */
export function pendingListRowCount(userId: string): number {
  return pendingListRows.get(userId)?.size ?? 0;
}

/** حالة كتابة القوايم — للتشخيص: دورة عالقة (`running: true` من غير شغل) = القوايم ما بتتكتبش. */
export function listFlushState(): { running: boolean; pendingUsers: number } {
  return { running: listFlushRunning, pendingUsers: pendingListRows.size };
}
let listFlushTimer: ReturnType<typeof setTimeout> | null = null;
let listFlushRunning = false;

function scheduleListFlush(): void {
  if (listFlushTimer !== null || listFlushRunning) return;
  listFlushTimer = setTimeout(() => {
    listFlushTimer = null;
    void flushPendingLocalInvoices();
  }, 0);
  // التطبيق بيتقفل؟ الصفوف تتكتب قبل ما يروح — الكتابة سريعة، والمستخدم مش مستني حاجة.
  if (typeof window !== "undefined" && !listFlushHooked) {
    listFlushHooked = true;
    window.addEventListener("pagehide", () => {
      void flushPendingLocalInvoices();
    });
  }
}
let listFlushHooked = false;

/**
 * بيكتب الصفوف المستنية في قوايم الجهاز، قايمة واحدة في كل دورة. بيتنادى من المؤقت، ومن
 * `pagehide`، ومن الاختبارات — وفي كل الحالات بيرجع بسرعة لو مفيش حاجة مستنية.
 */
export async function flushPendingLocalInvoices(opts?: { background?: boolean }): Promise<void> {
  /**
   * **الحفظ ما بيستناش إعادة كتابة القوايم** (٢٦ ديسمبر ٢٠٢٦، شكوى مينا: «الحفظ بياخد خمس ثواني»).
   *
   * الـflush بيكتب ٣ قوايم (`invoices_full` · `invoices` · `invoices_recent`) وكل واحدة **القايمة
   * كلها**: على بيانات مينا ١٠٬٨٠٥ فاتورة = ٢٤٫٦٩ ميجا للقايمة، يعني ~٧٤ ميجا في الحفظ الواحد.
   * ده اللي كان بيوقف الشاشة خمس ثواني.
   *
   * والمكتوب ده **مش محتاج** يوقف الحفظ: صف المستند (`invoice:<id>`) بيتكتب في `rememberLocalInvoice`
   * قبل النداء ده، و`invoicesForScreen` في `data.ts` بتعمل اتحاد الأسماء الأربعة **وبتخلّي صف
   * المستند يكسب على صف القايمة دايمًا**. يعني الفاتورة ظاهرة على طول، والقوايم كاشات بتلحق بعدها.
   *
   * فالمسار اللي بيستناه الحفظ (`background: true`) بيرجع بعد صف المستند، والقوايم بتتكتب بعد
   * ١٫٥ ثانية — بعد ما الشاشة تكون رجعت. باقي النداءات (استرجاع، ترحيل) بتستنى زي ما كانت.
   */
  if (opts?.background) {
    scheduleBackgroundFlush();
    return;
  }
  /**
   * **الكتابة بتيجي في الدور، ما بترجعش فاضية** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع على vc363: فاتورتين
   * ورا بعض، وبعد الريفريش واحدة بس — والتانية ضاعت من الكاش والطابور).
   *
   * كان هنا `if (listFlushRunning) return;`: النداء التاني (اللي `applyQueuedLocally` بتستناه بعد
   * الحفظ) كان يرجع **فورًا** وهو لسه ما كتبش، وبعده الصف بيتشال من الطابور — فلو الريفريش/التنقّل
   * حصل قبل دورة الكتابة الجاية، المستند يبقى مش في القايمة ولا في الطابور. دلوقتي النداءات بتصطف
   * في سلسلة واحدة، وكل نداء بيستنى اللي قبله، وبعدها بيكتب اللي لسه مستني.
   */
  const run = listFlushChain.then(() => flushOnce()).then(() => flushOnce());
  listFlushChain = run.catch(() => undefined);
  return run;
}

/** تأجيل كتابة القوايم في مسار الحفظ — بعد ما الشاشة ترجع. */
const BACKGROUND_FLUSH_MS = 1500;
let backgroundFlushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleBackgroundFlush(): void {
  if (backgroundFlushTimer !== null) return;
  /**
   * **وقت فراغ الأول** (٢٦ ديسمبر ٢٠٢٦): الكتابة ~٧٤ ميجا، فلو نزلت في نص رسم شاشة الفواتير هتبان
   * كأن الحفظ لسه شغال. `requestIdleCallback` بتخليها تستنى الفراغ، والحد الأقصى ٤ ثواني عشان
   * القوايم ما تتأخرش أكتر من كده لو الجهاز مش فاضي.
   */
  const run = () => {
    backgroundFlushTimer = null;
    void listFlushChain.then(() => flushOnce()).catch(() => undefined);
  };
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof idle === "function") {
    backgroundFlushTimer = idle(run, { timeout: 4000 }) as unknown as ReturnType<typeof setTimeout>;
    return;
  }
  backgroundFlushTimer = setTimeout(run, BACKGROUND_FLUSH_MS);
}

/** سلسلة الكتابة: نداء واحد في المرة، والباقي مستني دوره. */
let listFlushChain: Promise<void> = Promise.resolve();

async function flushOnce(): Promise<void> {
  const batch = [...pendingListRows.entries()].filter(([, rows]) => rows.size > 0);
  if (batch.length === 0) return;
  /**
   * **العلم لازم يرجع `false` حتى لو الدورة رمت** (٢٧ ديسمبر ٢٠٢٦، قياس مخزن مينا: `invoices_full:owner`
   * و`invoices_recent:owner` واقفين على ٠١:٢٥ و`invoices:owner` على ٠٢:١٤).
   *
   * `listFlushRunning = false` كان في آخر الدالة بلا `finally`. استثناء واحد في نص الدورة كان بيسبه
   * `true` للأبد، و`scheduleListFlush` بتبدأ بـ`if (listFlushTimer !== null || listFlushRunning) return;`
   * — يعني **كل حفظ بعد كده ما بيجدولش كتابة قوايم خالص** لباقي الجلسة. الكتابة الصريحة
   * (`flushPendingLocalInvoices()` اللي بينتظرها الترحيل) كانت لسه بتشتغل، والـpersister بيكتب
   * `invoices:<scope>` من كاش الكويري — فالمفتاح ده يبان حي والتانيين واقفين.
   */
  listFlushRunning = true;
  try {
  for (const [userId, rows] of batch) {
    /** قايمة واحدة على الأقل اتكتبت في الدورة دي — عندها بس الصفوف تتشال من المستني. */
    let wroteAny = false;
    /**
     * **الصف ما يتشالش من «المستني» قبل ما يتكتب فعلًا** (٢٦ ديسمبر ٢٠٢٦): كان بيتشال من الماب قبل
     * الكتابة، فأي ريلود في نص الكتابة يخليه مش في الماب ولا في القايمة. دلوقتي بيتشال بعد الكتابة،
     * وبس الصفوف اللي اتكتبت — اللي اتضاف في النص بيفضل مستني.
     */
    const fresh = [...rows.values()];
    for (const row of fresh) {
      if (row.party_id) {
        const name = `party_invoices:${row.party_id}`;
        /**
         * **كتابة قايمة طرف ما توقفش قوايم الفواتير** (٢٧ ديسمبر ٢٠٢٦، قياس مخزن مينا: `invoices_full:owner`
         * واقف ٠١:٢٥ و`invoices:owner` ٠٢:١٤). الكتابة هنا كانت **بلا حماية**: استثناء واحد من قايمة
         * طرف واحدة كان بيوقف `flushOnce` قبل ما توصل للقوايم التلاتة، والصفوف تفضل مستنية، وكل دورة
         * تفشل من نفس المكان — فالمرايا القديمة تفضل قديمة والقراءة تقول رقم قديم.
         */
        try {
          const saved = await readOfflineEntry<Invoice[]>(name, userId).catch(() => undefined);
          if (Array.isArray(saved)) {
            const next = [row, ...saved.filter((x) => x?.id !== row.id)];
            await writeOfflineEntry(userId, name, { data: next, savedAt: Date.now(), queryKey: ["party_invoices", row.party_id] } as never);
          }
        } catch (e) {
          console.warn(`offline mirror: party list ${name} not written (${fresh.length} rows waiting)`, e);
          noteMirrorEvent({ name, reason: "threw", after: fresh.length, detail: String((e as Error)?.message ?? e) });
        }
        await yieldToUi();
      }
    }
    /**
     * **مصدر واحد: `invoices` بس** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد بعد خريطة المفاتيح).
     *
     * كان الـflush بيكتب ٤ قوايم: `invoices` و`invoices_full` و`invoices_page` و`invoices_recent`.
     * و`invoices_page` كان بيقرا النسخة **المجرّدة** ويكتب على المفتاح **المقيّد**
     * `invoices_page:300:<scope>` — يعني بيدمج مع قايمة مش هي اللي الشاشة بتقرا منها، ولو المجرّدة
     * فاضية بيكتب صف واحد فوق الـ٣٠٠ صف. ده كان بيمسح القايمة بعد أي تنقّل.
     *
     * القاعدة الجديدة: القايمة اللي على الجهاز اسمها `invoices`، وبس. `invoices_page` بقى **مشتق**
     * منها في `invoicesFirstPageQuery`، فممنوع أي كتابة فيه من هنا.
     *
     * **تصحيح (٢٨ ديسمبر ٢٠٢٦):** كان مكتوب هنا «`invoices_full` اتشال (مفيش شاشة بتقرا منه)» —
     * وده كان غلط، الكود كان لسه بيكتبه، و`data.ts:1174` كان لسه بيقراه. التعليق اللي بيكدب على
     * الكود بيخلي اللي بعده يبني على أساس غلط.
     */
    /**
     * **القوايم التلاتة بتتكتب بنفس الصفوف المدمجة** (٢٧ ديسمبر ٢٠٢٦): `invoices_full` كان بيتكتب
     * بلقطة أقدم من `invoices` (دامب مينا: ٠١:٢٥ مقابل ٠٢:١٤)، والقايمة كانت بتقرا منه ⇒ تعديل
     * ٣٠٠⇒٤٠٠ يظهر في التقارير ويغيب عن القايمة. القاعدة: **اللي بيتكتب، بيتكتب صح** — نفس الصفوف
     * المدمجة في كل قايمة، والقراءة بترتّب بالأحدث (`unionByFreshness`) كمان.
     */
    /**
     * **قايمة واحدة في الحفظ، مش تلاتة** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «ليه بتكتب ٣ قوايم كاملة في
     * كل حفظ؟»). كانت التلاتة بتتكتب كل مرة، وكل واحدة بتقرا نسختها كاملة وتكتبها كاملة: على
     * ١٠٬٨٠٥ فواتير ≈ ٢٤٫٦٩ ميجا للقايمة ⇒ ~٧٤ ميجا في الحفظ الواحد، وده اللي بيملّي التخزين
     * ويخلّي كتابة المستند (`invoice:<id>`) تفشل.
     *
     * اللي بيتكتب دلوقتي: `invoices:<scope>` — اللي القايمة والرئيسية والتقارير بيقروا منه.
     * `invoices_full` **مالهاش قارئ** غير احتياطي في `data.ts:1174`، و`invoices_recent` مالهاش
     * قارئ خالص (`data.ts:1753` مفتاح استعلام اسمه `invoices_recent` بس القراءة الفعلية من
     * `invoices`). الاتنين بيتكتبوا من مسار الاسترجاع/الـpersister.
     */
    for (const listBase of ["invoices"] as const) {
      /**
       * **الكتابة على نفس الاسم اللي الـpersister بيكتب عليه** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc365:
       * `invoices` = ١ صف و`invoices:owner` = ٢، والقايمة بتعرض ١).
       *
       * الـpersister بيسمّي القايمة `invoices:<scope>` (من مفتاح الاستعلام `["invoices", scope]`)،
       * والـflush كان بيكتب الاسم **المجرّد** `invoices` — فبقى فيه كاتبان ومساحتان: واحد بيبني
       * قايمة من صف واحد (الطابور) ويكتبها على المجرّد، والتاني بيكتب القايمة الحقيقية على المقيّد.
       * الشاشة كانت بتقرا المجرّد ⇒ صف واحد. دلوقتي الاسم واحد: `invoices:<scope>`.
       */
      const listName = `${listBase}:${scopeKey()}`;
      const listCopy = await readOfflineEntry<Invoice[]>(listName, userId).catch(() => undefined);
      /**
       * **الحارس بيقيس على النسختين** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: مرآة الفواتير ١٠,٨٣٠ ⇒ ٥٠٠).
       *
       * `base` كانت بتتقرا من الاسم **المقيّد** بس. على جهاز القايمة الكاملة عنده تحت الاسم
       * **المجرّد** (`invoices` — اللي كان الكاتب القديم بيكتبه)، القراءة المقيّدة بترجع فاضي،
       * فـ`merged` = الصفوف المستنية بس (بضع مئات)، وشرط «ممنوع قايمة أقصر» بيقارن ٥٠٠ بـ٠
       * فيعدّي — والكتابة تحط ٥٠٠ مكان الاسم اللي القارئ بيشوفه. الحارس كان بيقيس على القايمة الغلط.
       *
       * دلوقتي: الأساس = اتحاد المقيّد والمجرّد بالـid. أي كتابة أقل من الاتنين بترفض، والصفوف
       * المجرّدة بتتنقل معاها فما بتضيعش.
       */
      const legacyCopy = await readOfflineEntry<Invoice[]>(listBase, userId).catch(() => undefined);
      const baseById = new Map<string, Invoice>();
      for (const row of [...(Array.isArray(listCopy) ? listCopy : []), ...(Array.isArray(legacyCopy) ? legacyCopy : [])]) {
        const id = String((row as { id?: unknown } | null)?.id ?? "");
        if (id && !baseById.has(id)) baseById.set(id, row);
      }
      const base = [...baseById.values()];
      const ids = new Set(fresh.map((r) => r.id));
      const merged = [...fresh, ...base.filter((x) => !ids.has(x?.id))].sort((a, b) =>
        a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
      );
      /**
       * **ممنوع كتابة قايمة أقصر من اللي موجودة.** لو القراءة رجعت فاضية والصفوف الجديدة أقل من
       * الموجود، ده مش حذف — ده قراءة فشلت. منكتبش.
       */
      if (merged.length < base.length) {
        console.warn(`offline mirror: ${listName} not written — merged ${merged.length} < base ${base.length}`);
        noteMirrorEvent({ name: listName, reason: "shorter", before: base.length, after: merged.length });
        continue;
      }
      /**
       * **قايمة واحدة تفشل ما تمنعش التانية** (٢٧ ديسمبر ٢٠٢٦): نفس السبب اللي فوق. ولو ولا قايمة
       * اتكتبت، الصفوف **ما تتشالش** من المستني — تتحاول تاني في الدورة الجاية بدل ما تضيع.
       */
      try {
        /**
         * **القايمة بتتأكد بالقراءة** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد): `writeOfflineEntry` عمرها ما
         * بترمي، فـ`wroteAny = true` كانت بتتشال من الكتابة اللي ممكن تكون فشلت — والصفوف تتشال من
         * `pendingListRows` وتضيع فرصة الكتابة الوحيدة.
         */
        const wrote = await writeOfflineEntryVerified(userId, listName, {
          data: merged,
          savedAt: Date.now(),
          queryKey: [listBase, scopeKey()],
        } as never).catch(() => false);
        if (wrote) wroteAny = true;
        else {
          console.warn(`offline mirror: list ${listName} not confirmed (${merged.length} rows)`);
          noteMirrorEvent({ name: listName, reason: "threw", before: base.length, after: merged.length, detail: "verified=false" });
        }
      } catch (e) {
        console.warn(`offline mirror: list ${listName} not written (${merged.length} rows)`, e);
        noteMirrorEvent({ name: listName, reason: "threw", before: base.length, after: merged.length, detail: String((e as Error)?.message ?? e) });
      }
      await yieldToUi();
    }
    const map = pendingListRows.get(userId);
    if (map && wroteAny) {
      for (const row of fresh) map.delete(row.id);
      if (map.size === 0) pendingListRows.delete(userId);
    }
    void markOfflineStale(
      ["party_balances", "party_aging", "home_summary", "doc_counts", "invoices", "invoices_full", "invoices_recent", "invoices_page"],
      userId,
    ).catch(() => undefined);
  }
  } finally {
    listFlushRunning = false;
  }
}

/**
 * The server-side figures a delete changes: party balances, the home totals, stock, the activity
 * log. Fired in the background and never awaited — waiting for them is what made a delete feel
 * like a download.
 */
export function refreshAfterInvoiceChange(qc: QueryClient): void {
  const keys = [
    "invoices",
    "invoices_full",
    "party_balances",
    "party_invoices",
    "party_payments",
    "party_aging",
    "home_summary",
    // عدّاد المستندات على السيرفر: هو اللي بيقول للشاشة «فيه كام لسه ما نزلش». من غيره الشاشة
    // كانت تقول «فيه ٠ لسه ما نزلش» والجهاز ناقصه مستند — يعني بتقول للمستخدم إن البيانات كاملة
    // وهي ناقصة (بلاغ المراجعة، ٢٠ ديسمبر).
    "doc_counts",
    // `save_invoice` بتعمل العميل لو ما كانش موجود، فالقايمة اسمها لازم تتقرا تاني كمان.
    "customers",
    "suppliers",
    "products",
    "product_stock",
    "stock_transfers",
    "activity_log",
    "invoice_items",
    "invoices_lines_since",
    "invoices_recent",
    "invoices_page",
    "notifications",
  ];
  for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
}

/**
 * The figures a saved invoice moves, read again now instead of whenever a screen happens to open.
 *
 * `invalidateQueries()` on its own only refetches the queries a screen is showing at that moment.
 * The customers list is not on screen while the invoice is being saved, so its answer stayed at the
 * number from before the sale, and the list and the invoice disagreed about the same customer: the
 * invoice said 1,500 and the list said 0. Refetching every copy of these keys - shown or not - is
 * what keeps the screens, and the copy written on the device, on one number.
 */
export function refreshBalancesNow(qc: QueryClient): void {
  /**
   * **اللي بيتقرا من نسخة السيرفر** — دول بس اللي بيتعلّموا «حيّ» بعد القراءة (`markListLive`).
   */
  const serverCopy = ["party_balances", "party_aging", "home_summary", "doc_counts"] as const;
  /**
   * **واللي بيتحسب على الجهاز** (٢٩ ديسمبر ٢٠٢٦، عيب «القايمة ٧١٠ والكشف ١٫٥٠٠»):
   *
   * `local_db_balances` كان ناقص من إعادة القراءة دي، والفهرس نفسه بيتحدّث مع كل كتابة — فالقايمة
   * كانت بتقرا خريطة قبل الحفظ (`staleTime` ٣٠ ثانية) والكشف (اللي بيحسب من المستندات) يقول رقم
   * تاني. القياس: خريطة ١٫٠٠٠ ← ٦٠٠ في نفس الجلسة بعد سند.
   *
   * ونفس الفتحة كانت في التلاتة اللي بعدها: كلهم بيتحسبوا من المستندات/القاعدة وما كانوش بيتقرّوا
   * تاني بعد الحفظ:
   * - `local_db_party_last_at`: ترتيب «الأحدث» في قايمة الأطراف.
   * - `local_db_sales`: بيع اليوم/الشهر من القاعدة.
   * - `local_db_recent`: آخر الفواتير في الرئيسية.
   * - `statement`: كشف الحساب.
   */
  const computed = [
    "local_db_balances",
    "local_db_party_last_at",
    "local_db_sales",
    "local_db_recent",
    "statement",
  ] as const;
  for (const key of [...serverCopy, ...computed] as const) {
    // refetchQueries, not invalidateQueries: invalidation only re-runs a query a screen is showing,
    // and a list that is not on screen kept the figure from before the sale or the voucher.
    void qc
      .refetchQueries({ queryKey: [key], type: "all" })
      // The read landed: the figures on the screens are the server's again, so the strip that says
      // they are from a saved copy comes down. A read that failed is marked by withOfflineFallback
      // itself (it serves the device copy and says so), which is the honest state.
      .then(() => {
        if ((serverCopy as readonly string[]).includes(key)) markListLive(key as never);
      })
      .catch(() => undefined);
  }
}

/**
 * A voucher that is still on the device and has not reached the server.
 *
 * Reading the balances now asks the server for a figure that does not have the receipt in it yet -
 * and with no connection it answers from the copy from before it. Either way the due comes back
 * for a moment, which is what a customer's cleared balance did the second after his receipt.
 * Nothing is read here: the copy is marked old, and the read happens when the queue says the write
 * landed, or on the next screen that opens.
 */
export function markMoneyCopyStale(): void {
  void markOfflineStale(["payments", "party_payments", "activity_log", "notifications", "party_balances", "party_aging", "home_summary", "invoices", "products", "stock", "reports"]).catch(() => undefined);
}

/**
 * A receipt or payment voucher, or a changed opening balance, moves what each party owes and the
 * home totals. Those come from the server, so they must be fetched again or the customers list
 * and the home screen keep showing the old number. Never awaited.
 */
export function refreshAfterMoneyChange(qc: QueryClient): void {
  // The receipt itself moves too: it belongs in the voucher list and in the party's own history.
  // Invalidating alone only re-runs a query a screen is showing, so a receipt taken from the
  // statement left the payments screen saying «مفيش سندات» and left the party's own list short of
  // the receipt it was just given. These are marked stale - which is what makes the next screen to
  // open read them again - and then read again here for the screens that are showing them.
  for (const key of ["payments", "party_payments", "activity_log", "notifications"]) {
    void qc.invalidateQueries({ queryKey: [key] });
    void qc.refetchQueries({ queryKey: [key], type: "all" }).catch(() => undefined);
  }
  /**
   * **بعد أي حفظ محلي: كل حاجة بتقرا الجداول اللي اتغيّرت تتعلّم «قديم» فورًا** (٢٣ ديسمبر ٢٠٢٦،
   * طلب مينا: «احفظ سند → الأرقام تتحدّث من غير reload»). الفواتير والمرتجعات والتحويلات بتحرّك
   * الأرصدة والتقارير والمخزون كمان، مش السندات بس. اللي بيتعلّم قديم هنا بيتقرا تاني أول ما
   * شاشته تفتح — من غير ما نستنى رد سيرفر ولا نعمل reload.
   */
  for (const key of [
    "invoices",
    "party_invoices",
    "products",
    "stock",
    "reports",
    "profit",
    "profit_rank",
    "uncosted",
    "home_summary",
    "statement",
    // **عدّادات المستندات** (٢٥ ديسمبر ٢٠٢٦، vc281): «١٢ فاتورة و٤ سند» فضل زي ما هو بعد حذف سند،
    // لأن `doc_counts` و`saved-row-counts` مكانوش في قايمة الإبطال دي خالص.
    "doc_counts",
    "saved-row-counts",
    /**
     * **مستندات الكشف من الجهاز** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: بعد سند ٥٠٠ الشاشة كتبت «المستحق ١٬٦٨٣»
     * فوق و«١٬١٨٣» في آخر سطر، لحد ما اتعمل ريفريش). الكشف بيبني رأسه من
     * `["statement_device_invoices", partyId]` و`["statement_device_payments", partyId]` بـ`staleTime`
     * ٣٠ ثانية، والقايمة اللي تحت بتضيف الطابور — فالسند الجديد كان بيدخل السطور وما بيدخلش الرصيد.
     * الإبطال بالبادئة بيغطي كل الأطراف.
     */
    "statement_device_invoices",
    "statement_device_payments",
  ]) {
    void qc.invalidateQueries({ queryKey: [key] });
  }
  // And the copy on the device: a restart reads these lists from it, and a copy written a second
  // before the receipt counted as fresh, so the customers list came back on the old balance.
  void markOfflineStale(["payments", "party_payments", "activity_log", "notifications", "party_balances", "party_aging", "home_summary", "invoices", "products", "stock", "reports"]).catch(() => undefined);
  // A voucher moves what the party owes, and the customers list is not on screen while it is being
  // written: invalidating alone left it on the figure from before the receipt. The balances are read
  // again here, and the copy on the device with them.
  refreshBalancesNow(qc);
}
