import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { noteMirrorRead } from "./freeze-probe";
import { traceNow, traceSince } from "./open-trace";
import { storedUserId } from "./auth-session";
import { invoiceItemsFromDocuments, lastUserId, readOfflineEntry } from "./offline-cache";
import { readQueue } from "./offline-queue";
import { readWrites } from "./write-queue";
import { deviceBalancesFor } from "./party-balances";
import { readPendingOpenings } from "./pending-opening";
import { openingForPaper } from "./paper-account";
import type { Expense, Invoice, InvoiceItem, Party, Payment, Product } from "./types";
import { paymentRowFromWrite } from "./queued-rows";

/**
 * **مصدر قراءة واحد** (٢٣ ديسمبر ٢٠٢٦).
 *
 * البرنامج محلي بالكامل: مفيش سيرفر يفضّي الطابور، فالكتابة بتفضل في `oqueue-v2` / `owrites-v1` والجداول
 * المحفوظة ممكن تبقى فاضية. كل شاشة كانت بتقرا من مكان مختلف، فطلع رقمين لنفس الحاجة: `/parties` ٣٨
 * و`/collections` صفر، والنسخة الاحتياطية فاضية، والعدّاد «0 فاتورة».
 *
 * القاعدة: **الطابور فوق الجداول، بلا تكرار بالـ`id`** (الطابور يكسب لأنه الأحدث). قراءة بس — مفيش أي
 * كتابة هنا، ومسار الحفظ ما بيتلمسش.
 */
export type ReadKind = "invoices" | "payments" | "parties" | "products" | "stock" | "cheques" | "expenses";

const ENTRY: Record<string, string> = {
  invoices: "invoices",
  payments: "payments",
  customers: "customers",
  suppliers: "suppliers",
  products: "products",
  cheques: "cheques",
  expenses: "expenses",
};

export async function currentUid(): Promise<string | undefined> {
  /**
   * **نفس المعرّف اللي الشاشات بتقرا بيه** (٢٥ ديسمبر ٢٠٢٦، P0 من المراجعة: `doc_counts` صفر
   * والقايمة صفر بعد الريلود). هنا كان `lastUserId()` بس، و`invoicesQuery` بتاخد `storedUserId()`.
   * لما الاتنين يختلفوا، `readAll` بيقرا معرّف والعدادات بتتحسب من صفوفه = صفر، والقايمة بتقرا
   * معرّف تاني. الجلسة الأول، وبعدها آخر مستخدم — نفس ترتيب `readEntryNamed`.
   */
  try {
    return storedUserId() ?? (await lastUserId()) ?? undefined;
  } catch {
    return undefined;
  }
}

async function savedRows<T>(key: string, user: string | undefined): Promise<T[]> {
  /**
   * **مين بيقرا القايمة دي وكام صف** (٢٨ ديسمبر ٢٠٢٦): التراس على `readSavedList` ما بيمسكش `readAll`
   * (دي بتقرا `readOfflineEntry`)، والبوابة شافت ٥٤٬٢٨٧ كائن سطر لسه في الرام. السطر ده بيسجّل
   * الاسم والصفوف والوقت ومين نادى — من غير `?trace=open` مفيش أي شغل.
   */
  const tRead = traceNow();
  const rows = await readOfflineEntry<unknown>(key, user ?? null).catch(() => undefined);
  if (tRead) {
    const n = Array.isArray(rows) ? rows.length : rows ? 1 : 0;
    const frame = (new Error().stack ?? "").split("\n").slice(2, 4).join(" ← ").replace(/https?:\/\/[^ )]+\//g, "");
    traceSince(`read:all:${key}`, tRead, `${n} صف · ${frame}`);
  }
  if (Array.isArray(rows)) return rows as T[];
  return rows && typeof rows === "object" ? [rows as T] : [];
}

/** الطابور فوق الجداول: نفس المعرّف يتحسب مرة واحدة، والطابور يكسب. */
function merge<T extends { id?: string }>(saved: T[], queued: T[]): T[] {
  if (queued.length === 0) return saved;
  const byId = new Map<string, T>();
  saved.forEach((r, i) => byId.set(r?.id ?? `#${i}`, r));
  queued.forEach((r, i) => byId.set(r?.id ?? `#q${i}`, r));
  return [...byId.values()];
}

function queuedInvoices(user: string | undefined): Invoice[] {
  if (!user) return [];
  return readQueue(user)
    .filter((q) => q?.invoice && !q.invoiceSent)
    .map(
      (q) =>
        ({
          id: q.localId,
          ...q.invoice,
          created_at: q.invoice.created_at ?? new Date(q.createdAt).toISOString(),
          invoice_items: (q.items ?? []) as InvoiceItem[],
        }) as unknown as Invoice,
    );
}

/**
 * **صفوف الأطراف اللي الشاشة شافتها** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc250).
 *
 * القايمة والتحصيلات والكشف المجمّع بيقروا الأرصدة من `readAll("parties")` — وده بيقرا **نسخة
 * الجهاز المحفوظة**، واللي ممكن تكون اتكتبت وفيها `opening_balance: 0` (اتكتبت زمان، أو الطرف
 * اتولد من الطابور). ونفس اللحظة، صف الطرف اللي الشاشة والكشف بيقروه فيه الافتتاحي الصح — فالكشف
 * يقول ٤٥٢ والقايمة تقول ٤٨.
 *
 * الحل: أي صفوف أطراف بترجع من `partiesQuery` بتتسجّل هنا، والحساب بيفضّلها على النسخة المحفوظة.
 * صف واحد للحساب، وهو اللي الشاشة شايفاه.
 */
const freshPartyRows = new Map<string, Party[]>();

/** تاريخ ISO من قيمة مش مضمونة — بترجّع النهاردة بدل ما ترمي. */
function safeIso(value: unknown): string {
  const d = new Date(value as string | number);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function notePartiesRows(kind: string, rows: Party[] | null | undefined): void {
  if (!Array.isArray(rows)) return;
  freshPartyRows.set(kind, rows);
}

/**
 * **الصفوف اللي اتشالت على الجهاز ولسه ما وصلتش السيرفر** (٢٥ ديسمبر ٢٠٢٦، vc282).
 *
 * الحذف في الطابور كان بيتكتب في القايمة وبيتشال من الشاشة (`setQueryData`)، **بس `readAll` مكانش
 * بيشيله**: بيقرا المحفوظ ويزوّد عليه اللي في الطابور، ومابيطبّقش أي حذف. النتيجة: عدّاد المستندات
 * بيفضل زي ما هو بعد الحذف، والسند اللي اتحذف **يرجع في كشف الحساب** بعد إعادة الفتح — بالظبط اللي
 * حصل مع PV-00003 (اتحذف على vc280 ورجع على vc281).
 */
export function applyDeletes<T extends { id?: unknown }>(rows: readonly T[], gone: ReadonlySet<string>): T[] {
  if (gone.size === 0) return rows as T[];
  return rows.filter((r) => !gone.has(String(r?.id ?? "")));
}

/** أكواد الحذف اللي في الطابور دلوقتي. */
function queuedDeletes(user: string | null | undefined, ops: readonly string[]): Set<string> {
  const ids = new Set<string>();
  if (!user) return ids;
  for (const w of readWrites(user)) {
    if (!ops.includes(w.op)) continue;
    const id = String((w as { args?: { id?: unknown } }).args?.id ?? "");
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * **البنود على الطلب** (٢٧ ديسمبر ٢٠٢٦، قياس الذاكرة: فتح فاتورة كان بيقرا ٥٣٬٧٢٠ صف من التخزين
 * ويرفع الـheap لـ٣١٠ ميجا، والسبب `readAll("invoices")` ببنودها لكل حساب رصيد). الأرصدة والتقارير
 * بتقرا الإجماليات اللي في رؤوس الفواتير؛ البنود بتتطلب صريح من النسخة الاحتياطية والتصدير.
 */
export async function readAll(kind: ReadKind, opts: { withDocuments?: boolean } = {}): Promise<unknown[]> {
  const user = await currentUid();
  if (kind === "invoices") {
    /**
     * **نفس مصدر شاشة الفواتير** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc369: `doc_counts` واقف على ٥/١
     * والتقارير صفر بيع وصفر مشتريات، والقايمة فيها ٨).
     *
     * `readAll` كان بيقرا اسم واحد (`invoices`)؛ والصفوف بتتكتب في `invoices_full` كمان. التقارير
     * والعدّاد والنسخة الاحتياطية كلهم بيقروا من هنا، فمصدر واحد معناه رقم واحد.
     */
    const { invoicesForScreen } = await import("./data");
    const saved = await invoicesForScreen(user ?? "", { withDocuments: opts.withDocuments === true }).catch(() => [] as Invoice[]);
    return applyDeletes(merge(saved, queuedInvoices(user)), queuedDeletes(user, ["invoice_delete"]));
  }
  if (kind === "payments") {
    const saved = await savedRows<Payment>(ENTRY["payments"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "payment")
          // **حقول السند مسطّحة مش جوه `payload`** (٢٥ ديسمبر ٢٠٢٦، vc280): القراءة من `payload`
          // كانت بتطلع صف بلا مبلغ ولا طرف، فالرصيد ما بيتحركش بعد «اتحفظ».
          .map((w) => paymentRowFromWrite(w))
          .filter((p): p is Payment => !!p)
      : [];
    const merged = applyDeletes(merge(saved, queued), queuedDeletes(user, ["payment_delete"]));
    /**
     * **تعديل السند اللي لسه في الطابور بيتطبّق على القراءة** (٢٧ ديسمبر ٢٠٢٦، عيب مينا: كشف
     * 123,378.00 ورصيد 124,462.36 لنفس المورد).
     *
     * `payment_update` (تعديل مبلغ/اتجاه سند) كان بيتطبّق على نسخ الجهاز **وقت الإرسال للسيرفر** بس
     * — وفي الوضع المحلي مفيش إرسال، فالتعديل عاش في `_pending.writes` سبع أيام: الكشف والتصدير
     * بيقروا بعد تطبيق الطابور، والرصيد بيقرا الصف. دلوقتي كل قراءة من `readAll("payments")` بتشوف
     * التعديل، فمصدر واحد. **مفيش كتابة على أي صف مخزّن** — التطبيق عند القراءة، زي `invoice_delete`.
     */
    /**
     * **التعديل اللي في الطابور بيخسر لو الصف المخزّن أحدث منه** (٢٨ ديسمبر ٢٠٢٦، بوابة ١٦٨٣٥afc:
     * كشف عليان ١٢٣٬٣٧٨٫٠٠ مقابل كشف من كل مستنداته ١٢٤٬٤٦٢٫٣٦ — الفرق ١٬٠٨٤٫٣٦ بالظبط، وهو
     * ٤٬٠٢١٫٦٣ − ٢٬٩٣٧٫٢٧ في السند `S-16693`).
     *
     * التعديل اللي اتعمل على السند قبل الاستعادة عاش في الطابور، والاستعادة كتبت الصف بالقيمة
     * الصح (٢٬٩٣٧٫٢٧) — والقراءة كانت بتطبّق تعديل الطابور فوق الصف الجديد، فالنسخة القديمة ترجع
     * في كل قراءة، للأبد، ومفيش حاجة هتطبّقها على السيرفر في الوضع المحلي عشان تخلص.
     *
     * القاعدة: **الصف اللي اتكتب بعد التعديل بيكسب**. `createdAt` بتاع الحركة وقت ما اتعملت
     * التعديل، و`updated_at` بتاع الصف وقت ما اتكتب آخر مرة — لو الصف أحدث، التعديل بقى تاريخ ومش
     * بيتطبّق. التعديل الجديد (اللي أحدث من الصف) بيتطبّق زي ما هو، فالسلوك اللي اتعمل في ٢٧
     * ديسمبر ما اتغيّرش.
     */
    const stampOf = (row: Payment): number => {
      const raw = (row as { updated_at?: string | null; created_at?: string | null }).updated_at ?? (row as { created_at?: string | null }).created_at;
      const at = raw ? Date.parse(raw) : NaN;
      return Number.isFinite(at) ? at : 0;
    };
    const patches = new Map<string, { patch: Partial<Payment>; at: number }>();
    for (const w of user ? readWrites(user) : []) {
      if (w?.op !== "payment_update" || !w.args?.id) continue;
      const at = Number(w.createdAt) || 0;
      const seen = patches.get(String(w.args.id));
      if (!seen || at >= seen.at) patches.set(String(w.args.id), { patch: (w.args.patch ?? {}) as Partial<Payment>, at });
    }
    if (patches.size === 0) return merged;
    return merged.map((row) => {
      const hit = row?.id ? patches.get(row.id) : undefined;
      if (!hit) return row;
      // صف أحدث من التعديل ⇒ التعديل بقى قديم، والصف المخزّن هو الحقيقة.
      if (hit.at > 0 && stampOf(row) > hit.at) return row;
      return { ...row, ...hit.patch } as Payment;
    });
  }
  if (kind === "parties") {
    const fresh = (name: string): Party[] | undefined => freshPartyRows.get(name);
    /**
     * **الافتتاحي من مخزنه، زي ما الكشف بيعمله** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على 1.9.257).
     *
     * صف الطرف القديم (اتعمل على 1.9.251) شايل ٠، والـ٥٠٠ بتاعته في مخزن `pending-opening`. الكشف
     * وفاتورة جديدة بياخدوا `openingForPaper(صف، المخزن)`، والخريطة كانت بتاخد الصف زي ما هو ⇒
     * القايمة والرئيسية ٠. **نفس المصدر، مش مصدر تالت.**
     */
    const openings = user ? readPendingOpenings(user) : new Map<string, number>();
    const withOpening = (rows: Party[]): Party[] =>
      openings.size === 0
        ? rows
        : rows.map((p) => {
            const id = String((p as { id?: string | null }).id ?? "");
            const pending = openings.get(id);
            if (pending === undefined) return p;
            return { ...p, opening_balance: openingForPaper((p as { opening_balance?: number | string | null }).opening_balance, pending) };
          });
    /**
     * **كل صف بيقول نوعه** (٢٤ ديسمبر ٢٠٢٦، vc266): القايمة بترجّع العملاء وبعدهم الموردين في مصفوفة
     * واحدة بلا علامة، فأي حد بيفصلهم بـ`party_type` (خريطة الأرصدة) كان بيحط **كل الموردين
     * المحفوظين** في سلة العملاء ⇒ رصيد المورد يتكوّن من الحركات بس (‎−٧٠٠ بدل ٢٠٬٢٧٩).
     */
    const tag = (rows: Party[], party_type: "customer" | "supplier"): Party[] =>
      (Array.isArray(rows) ? rows : [])
        // صف فاضي أو مش كائن (نسخة قديمة/طابور نصه مكتوب) بيتشال بدل ما يوقّع الشاشة.
        .filter((r) => !!r && typeof r === "object")
        .map((r) => ((r as { party_type?: string }).party_type ? r : ({ ...r, party_type } as Party)));
    const customers = tag(withOpening(fresh("customers") ?? (await savedRows<Party>(ENTRY["customers"]!, user))), "customer");
    const suppliers = tag(withOpening(fresh("suppliers") ?? (await savedRows<Party>(ENTRY["suppliers"]!, user))), "supplier");
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "party")
          .map((w) => {
            const a = w.args as { id?: string | null; kind?: string; payload?: object };
            return {
              ...(a.payload ?? {}),
              id: a.id ?? w.clientId,
              // **كل معرّفات الطرف** (٢٤ ديسمبر ٢٠٢٦، 1.9.259): المستندات ممكن تكون مكتوبة بمعرّف
              // غير اللي الصف شايله (الفاتورة بتاخد `clientId` وقت الإنشاء، والتعديل بيمشي على
              // `args.id`). بنحتفظ بالاتنين على الصف عشان الحساب يلاقي المستندات مهما كان مفتاحها.
              clientId: w.clientId,
              qid: w.qid,
              party_type: a.kind === "suppliers" ? "supplier" : "customer",
              created_at: new Date(w.createdAt).toISOString(),
            } as unknown as Party;
          })
      : [];
    const customersQ = queued.filter((p) => (p as { party_type?: string }).party_type !== "supplier");
    const suppliersQ = queued.filter((p) => (p as { party_type?: string }).party_type === "supplier");
    return [...merge(customers, withOpening(customersQ)), ...merge(suppliers, withOpening(suppliersQ))];
  }
  if (kind === "products") {
    const saved = await savedRows<Product>(ENTRY["products"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "product")
          .map((w) => {
            const a = w.args as { id?: string | null; payload?: object };
            return { ...(a.payload ?? {}), id: a.id ?? w.clientId, created_at: new Date(w.createdAt).toISOString() } as Product;
          })
      : [];
    return merge(saved, queued);
  }
  if (kind === "expenses") {
    const saved = await savedRows<Expense>(ENTRY["expenses"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "expense")
          .map((w) => ({ ...((w.args as { payload?: object }).payload ?? {}), id: (w.args as { id?: string }).id ?? w.clientId }) as Expense)
      : [];
    return merge(saved, queued);
  }
  return savedRows<unknown>(ENTRY[kind] ?? kind, user);
}

/**
 * **كل الأرصدة مرة واحدة** — الشاشات بتعرض قايمة أطراف، فنداء لكل طرف معناه ١٠٠٠ نداء على ١٠٠٠ عميل.
 * نفس `devicePartyBalances` اللي كل الشاشات بتستخدمه، فوق صفوف `readAll`.
 */
export async function balancesOfParties(): Promise<Map<string, number>> {
  /**
   * **من قاعدة الجهاز الأول** (٢٧ ديسمبر ٢٠٢٦): القاعدة بتحسب نفس الرقم بـSQL من غير ما تحمّل كل
   * الفواتير والسندات في الرام. والقراءة دي **قبل** أي `readAll`، عشان الفايدة تكون في الذاكرة مش
   * في الوقت بس. القاعدة ما بترجّعش رقم غير لما تكون معتمدة بتطابق كل طرف بالقرش (بوّابة
   * `local-db-session`)، وأي `null` بيرجّعنا للذاكرة زي الأول.
   */
  const current = await currentUid().catch(() => undefined);
  /**
   * **القاعدة ما بتقراش لو فيه تعديل سند لسه في الطابور** (٢٧ ديسمبر ٢٠٢٦): القاعدة بتحسب من الصفوف
   * المخزّنة، وتعديل `payment_update` بيتطبّق عند القراءة على المستندات — فلو رجعنا للقاعدة هنرجع
   * للرقم اللي من غير التعديل، والفرق يرجع تاني. الحالة دي بتخلّينا نحسب من المستندات المعدّلة.
   */
  const pendingVoucherEdits = current
    ? readWrites(current).some((w) => w?.op === "payment_update" || w?.op === "payment_delete")
    : false;
  if (current && !pendingVoucherEdits) {
    const { localDbBalances } = await import("./local-db-session");
    const fromDb = await localDbBalances(current).catch(() => null);
    if (fromDb) {
      noteBalanceSource(current, "db", { parties: fromDb.size, invoices: 0, payments: 0 });
      return fromDb;
    }
  }
  const [parties, invoices, payments] = await Promise.all([
    readAll("parties") as Promise<Party[]>,
    readAll("invoices") as Promise<Invoice[]>,
    readAll("payments") as Promise<Payment[]>,
  ]);
  /**
   * **المستند بيلاقي طرفه مهما كان مفتاحه** (٢٤ ديسمبر ٢٠٢٦، 1.9.259).
   *
   * الفاتورة بتتكتب بمعرّف، وصف الطرف ممكن يكون شايل معرّف تاني (`clientId` أو `qid` بتاع عملية
   * الإنشاء). لما الاتنين يختلفوا، الافتتاحي بيقعد على مفتاح والمستندات على مفتاح، واللي بيظهر في
   * القايمة هو مفتاح المستندات — ٠. كل معرّف بيتحوّل لمعرّف الصف قبل الحساب، والافتتاحي بيتحسب مرة
   * واحدة لأنه على الصف نفسه.
   */
  const map = deviceBalancesFor(parties, invoices as Invoice[], payments as Payment[]);
  noteBalanceSource(current, "documents", { parties: parties.length, invoices: invoices.length, payments: payments.length });
  return map;
}

/**
 * **الأرصدة بتقول مصدرها بعدد** (٢٨ ديسمبر ٢٠٢٦، سؤال مراجع الفلوس: ٣ أطراف أرصدتهم واقفة على
 * تواريخ مختلفة). الرقم بيتحسب من المخزن (`readAll`/قاعدة الجهاز) مش من صفحة، لكن «المخزن» ممكن
 * يكون هو نفسه مقصوص — والسطر ده بيقول من فين الرقم وكام مستند شافه، عشان الفرق يتقاس مش يتخمّن.
 */
function noteBalanceSource(userId: string | undefined, source: "db" | "documents", counts: { parties: number; invoices: number; payments: number }): void {
  if (!userId || typeof localStorage === "undefined") return;
  const key = `balance-source-v1:${userId}`;
  try {
    /**
     * **قبل/بعد في نفس السجل** (٢٨ ديسمبر ٢٠٢٦): المطلوب «الرصيد بعد فتح كشف الحساب = الرصيد قبله»،
     * وده يتقاس بعدد المستندات اللي الحساب شافها. بنسيب الحساب اللي قبله جوّه السجل، فأول ما الرقم
     * يتغير بعد فتح كشف، `prev` و`invoices` بيقولوا إن المخزن نقص.
     */
    const prevRaw = localStorage.getItem(key);
    const prev = prevRaw ? (JSON.parse(prevRaw) as { source?: string; invoices?: number; payments?: number; parties?: number; at?: number }) : null;
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), source, ...counts, prev: prev ?? null }));
  } catch {
    /* عدّاد تشخيص، مش جزء من الحساب */
  }
}

/** رصيد طرف واحد — غلاف حوالين `balancesOfParties` عشان ما يبقاش فيه حساب تاني في البرنامج. */
export async function balanceOfParty(id: string): Promise<number> {
  const map = await balancesOfParties();
  for (const [key, value] of map) if (key.endsWith(`:${id}`)) return value;
  return 0;
}

/**
 * نفس `readAll` كخطاف للشاشات: مصدر واحد، وكاش واحد. الشاشات اللي بتعرض عملاء أو فواتير بتقرا منه
 * بدل ما كل واحدة تنادي استعلامها — أي مكان لسه بيقرا الجداول مباشرة بيفضل شايف صفر.
 */
/**
 * آخر بيانات اتعدّت لكل قايمة — على مستوى الوحدة مش المكوّن: إعادة تركيب الشاشة بتعمل `useRef` جديد،
 * والعدّاد كان بيزوّد مع إن البيانات هي هي (نفس المرجع من الكاش).
 */
const lastCounted = new Map<string, unknown>();

export function useReadAll<T = unknown>(kind: ReadKind, opts: { enabled?: boolean } = {}): T[] {
  const { data } = useQuery({
    queryKey: ["read_all", kind],
    queryFn: () => readAll(kind),
    // الشاشة اللي عندها الرقم من مصدر تاني (قاعدة الجهاز) ما بتحمّلش القايمة كلها في الرام.
    enabled: opts.enabled ?? true,
    /**
     * **مش صفر** (٢٤ ديسمبر ٢٠٢٦): `staleTime: 0` كان بيخلي كل تنقلة وكل رجوع للتاب يعيد قراءة
     * ميرور الجهاز كامل، والمرجع الجديد بيرمي كل `useMemo` تحته (أرصدة، مخزون، فواتير). ٣٠ ثانية
     * زي باقي البرنامج، والإبطال (`invalidateQueries`) بيفضل شغال — فالجديد بيظهر فورًا.
     */
    /**
     * **قراءة الميرور ما بتتكررش بلا سبب** (٢٨ ديسمبر ٢٠٢٦، المراجع: جلسة ساكنة ٣١ ثانية فيها ٣
     * قراءات وأحداث ٠ — يعني كل ~١٠ ثواني قراءة كاملة والقايمة ما اتغيّرتش). `staleTime` بقى ٥
     * دقايق: أي كتابة بتعمل `invalidateQueries` فالقراءة بتحصل فورًا لما فيه تغيير فعلًا.
     */
    staleTime: 300_000,
  });
  /**
   * **العدّاد بيعدّ قراءة حقيقية، مش رسم** (٢٤ ديسمبر ٢٠٢٦): `noteMirrorRead` كانت في جسم الرندر،
   * فأي رسم كان بيزوّد الرقم — ٦١٥ «قراءة» في الدقيقة كانت في الحقيقة ٦١٥ رسم. بقت في إفكت بيتنفذ
   * لما البيانات نفسها تتغيّر (مرجع جديد)، والرقم بقى معبّر. سطر السجل نفسه زي ما هو.
   */
  useEffect(() => {
    if (lastCounted.get(kind) === data) return;
    lastCounted.set(kind, data);
    noteMirrorRead(String(kind), data);
  }, [kind, data]);
  return (data ?? []) as T[];
}

/**
 * **بنود الفواتير من مخزن الجهاز** (٢٤ ديسمبر ٢٠٢٦، بلاغ مينا التاني: «فاتورة المشتريات مش بتزوّد
 * المخزون»).
 *
 * قايمة الفواتير اللي على الجهاز بتتنزّل بأعمدة الرأس بس (`INVOICE_DOWNLOAD_COLS`) — **من غير
 * بنود**. فحساب المخزون اللي بيمشي على القايمة دي كان بياخد صفر حركة من كل مستند محفوظ، والحركة
 * الوحيدة اللي بتتحسب هي اللي لسه في الطابور. والبنود موجودة على الجهاز في مخزنها (`invoice_items`).
 */
/**
 * **بعد أول رسم، مش قبله** (٢٧ ديسمبر ٢٠٢٦، قياس CDP على دامب مينا): قراءة بنود المستندات بتفتح
 * cursor على IndexedDB وتفكّ ١٠٬٨٠٥ صف (≈٤٢ ميجا) على الـmain thread. البروفايل: **١٩٫٥٪ من العينات
 * في `offline-cache`**، و`first-paint` عند ٨٤ مللي مقابل `first-contentful-paint` عند ٢٣٦٠ مللي —
 * يعني الصفحة كانت جاهزة والمحتوى محبوس ورا القراءة دي.
 *
 * الدالة دي بتستنى إطارين + وقت فراغ قبل ما تبدأ، فالشاشة بترسم الأول والبنود تيجي بعدها.
 */
function afterFirstPaint(): Promise<void> {
  return new Promise<void>((resolve) => {
    const idle = () => {
      const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
      if (typeof ric === "function") ric(() => resolve(), { timeout: 1500 });
      else setTimeout(resolve, 250);
    };
    const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => void }).requestAnimationFrame;
    if (typeof raf === "function") raf(() => raf(idle));
    else setTimeout(idle, 250);
  });
}

export function useDeviceInvoiceLines(): InvoiceItem[] {
  const { data } = useQuery({
    queryKey: ["read_all", "invoice_items"],
    queryFn: async () => {
      // الشاشة ترسم الأول؛ القراءة التقيلة تبدأ بعد أول إطار.
      await afterFirstPaint();
      const saved = await readOfflineEntry<InvoiceItem[]>("invoice_items").catch(() => undefined);
      /**
       * **صفوف المستندات قبل قايمة `invoice_items`** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc377→vc379:
       * فاتورة اتعدّلت ٢→٦ و`/products` فضل **٨** = 10−2 على تلات نسخ).
       *
       * القايمة دي بتتكتب مرة (`fillInvoiceItemsMirror`) من صفوف المستندات وقت ما تتقري، فبتحتفظ
       * بصورة قديمة للبنود. وصف المستند بيتكتب عند كل حفظ وتعديل. القراءة كانت بتفضّل القايمة لو
       * موجودة، فالمخزون يتحسب من صورة قديمة للأبد.
       */
      const uid = (await lastUserId().catch(() => null)) ?? storedUserId() ?? "";
      const fromDocs = uid ? await invoiceItemsFromDocuments(uid).catch(() => []) : [];
      if (fromDocs.length > 0) return fromDocs as unknown as InvoiceItem[];
      if (Array.isArray(saved) && saved.length > 0) return saved;
      /**
       * **البنود من صفوف المستندات** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc373: فاتورة ١ قطعة تعديلها لـ٣
       * حرّك الفلوس وساب المخزون ٤٩ — المفروض ٤٧). قايمة `invoice_items` مفيش كود إنتاجي بيكتبها في
       * الوضع المحلي: الحفظ بيكتب البنود جوّه صف الفاتورة (`invoice:<id>`). فالهوك ده كان بيرجّع
       * قايمة فاضية، وكل حساب مخزون مبني عليه (`documentStockMap`) كان بيدّي **صفر حركة** — البيع
       * والشراء والتعديل كلهم ما بيحركوش الرصيد على الشاشة.
       */
      return [];
    },
    staleTime: 30_000,
  });
  return data ?? [];
}
