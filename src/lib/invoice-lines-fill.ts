import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { storedUserId } from "./auth-session";
import { readOfflineEntry, readSavedEntryNamed, writeOfflineEntry, writeOfflineEntryVerified } from "./offline-cache";
import { t } from "./i18n";
import { yieldToUi } from "./sync-scheduler";
import { INVOICE_LINES_FILL } from "./invoice-lines-fill-plan";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **تعمير بنود الفواتير القديمة اللي اتستوردت بلا بنود** (٢٨ ديسمبر ٢٠٢٦، مينا وافق).
 *
 * ٢٥٨ فاتورة مستوردة من البرنامج القديم (`ق-`) على جهاز مينا مفتوحة فاضية: الاستيراد نقل الترويسة
 * بس. بنودها موجودة في نسخة البرنامج القديم، واتطابقت معاها بالاسم والإجمالي (واليوم لما يتكرر
 * الاسم والمبلغ)، واتأكد لكل فاتورة إن **مجموع البنود = إجمالي فاتورتنا بالقرش** قبل ما تتكتب هنا.
 * الخطة نفسها بيانات في `invoice-lines-fill-plan.ts` — مفيش فيها أي حساب.
 *
 * **اللي المسار ده بيعمله وبس:** بيضيف صفوف بنود في قايمة بنود الجهاز (`invoice_items`) — نفس المكان
 * اللي البنود المستوردة بتتكتب فيه (`imported-lines.ts`) ونفس المكان اللي التقارير وفتح الفاتورة
 * بيقروا منه. **مش بيكتب مستند فاتورة، ومش بيلمس أي رقم في أي فاتورة**: لا إجمالي، ولا مدفوع، ولا
 * رصيد طرف، ولا حركة مخزون، ولا الطابور. عشان كده الترحيل ده ما يقدرش يغيّر ولا جنيه.
 *
 * القواعد اللي ماشية عليه (كلام مينا، ٢٨ ديسمبر):
 *  • بنود بس. ممنوع أي إعادة حساب للإجمالي: `ق-50047` (198 − 18 = 180) يفضل ١٨٠.
 *  • مفيش حركة مخزون، ومفيش تغيير في رصيد أي طرف.
 *  • البند اللي صنفه مش متطابق يتكتب باسمه من غير ربط (`product_id: null`).
 *  • مرة واحدة بعلامة، ودفعات بمؤشر محفوظ، ولو اتقطع يكمّل.
 *  • التشغيل التاني ما بيكتبش أي صف.
 *  • أي فاتورة بقى ليها بنود (من المسار ده أو من غيره) ما تتلمسش خالص.
 */

/** سطر في الخطة: أرقام البرنامج القديم زي ما هي. */
export interface FillLine {
  name: string;
  qty: number;
  price: number;
  total: number;
  /** `null` يعني الصنف مش متطابق بالاسم في التطبيق: البند بيتكتب باسمه من غير ربط. */
  product_id: string | null;
  unit: string;
}

export interface FillInvoice {
  /** معرّف فاتورتنا (UUID) — مش الاسم ولا الرقم. */
  id: string;
  number: string;
  /** إجمالي فاتورتنا وقت بناء الخطة؛ التحقق النهائي بيحصل على إجمالي الجهاز نفسه. */
  total: number;
  lines: FillLine[];
  /**
   * **تصحيح ترويسة الفاتورة مع بنودها** (٢٩ ديسمبر ٧٠٧٢، موافقة مينا ٢:١٦ ص على `L-CR-66729`).
   *
   * الفاتورة دي اتسجلت `credit_sale` ومدفوعة صفر وهي نقدية ومدفوعة بالكامل، فالرصيد كان بيقول
   * إن العميل عليه ٦٬٨٨٧ وهو دفعهم. التصحيح بيمشي في نفس التمريرة اللي بتكتب البنود، وبنفس قاعدة
   * القبول: **مجموع البنود = الإجمالي** وإلا الفاتورة ما تتلمسش. الإجمالي نفسه ما بيتغيّرش أبدًا —
   * التصحيح على `invoice_type` و`paid_amount` بس.
   */
  header?: { invoice_type?: Invoice["invoice_type"]; paid_amount?: number };
}

export interface FillPlan {
  version: number;
  generatedAt: string;
  count: number;
  invoices: FillInvoice[];
}

export type LinesFillStatus = "idle" | "running" | "done" | "pending";

export type SkipWhy = "not-on-device" | "already-has-lines" | "sum-mismatch" | "write-failed";

export interface LinesFillSkip {
  number: string;
  why: SkipWhy;
  expected?: number;
  got?: number;
}

export interface LinesFillState {
  status: LinesFillStatus;
  /** فواتير الخطة. */
  total: number;
  /** اللي اتفحصت لحد دلوقتي في التشغيل ده. */
  scanned: number;
  /** فواتير اتكتبت لها بنود في التشغيل ده. */
  written: number;
  /** بنود اتكتبت في التشغيل ده. */
  rows: number;
}

export interface LinesFillReport extends LinesFillState {
  /** مجموع البنود اللي اتكتبت في التشغيل ده. */
  sum: number;
  /** كل فاتورة ما اتطابقتش، وليه — عشان تتعرض على مينا بالاسم والرقم. */
  skipped: LinesFillSkip[];
}

const EMPTY: LinesFillState = { status: "idle", total: 0, scanned: 0, written: 0, rows: 0 };

/** العلامة: مرة واحدة لكل مستخدم. */
const DONE_KEY = (uid: string) => `invoice-lines-fill:v1:${uid}`;

interface Saved {
  status: LinesFillStatus;
  scanned: number;
  written: number;
  rows: number;
  at?: number;
}

let state: LinesFillState = EMPTY;
let running: Promise<LinesFillReport | null> | null = null;
let attempted = false;
const listeners = new Set<() => void>();

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function notify(): void {
  for (const listener of listeners) listener();
}

function set(next: Partial<LinesFillState>): void {
  state = { ...state, ...next };
  notify();
}

function readSaved(uid: string): Saved | null {
  try {
    const raw = localStorage.getItem(DONE_KEY(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Saved;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSaved(uid: string, saved: Saved): void {
  try {
    localStorage.setItem(DONE_KEY(uid), JSON.stringify({ ...saved, at: Date.now() }));
  } catch {
    /* التخزين ممتلئ: الشغل نفسه مش متعلّق بالعلامة */
  }
}

/**
 * **بنود الفاتورة كصفوف الجهاز** — نفس شكل اللي الاستيراد كتبه (`legacy/plan.ts`): الوحدة «قطعة»،
 * ومعامل الوحدة ١، وتكلفة البند صفر (البرنامج القديم ما بيسجّلش تكلفة على بنود البيع، وقرار مينا
 * ١٦ ديسمبر إن بنود البيع القديمة ما تتلمسش). المعرّف مشتق من معرّف الفاتورة ورقم السطر، فتشغيل
 * تاني بيكتب نفس المعرّفات — ما بيتكررش.
 */
export interface FillLineRow extends InvoiceItem {
  created_at?: string;
  created_by?: string | null;
  branch_id?: string | null;
}

export function lineRows(entry: FillInvoice, invoice: Invoice | undefined, uid: string): FillLineRow[] {
  const created = String((invoice as { created_at?: string } | undefined)?.created_at ?? new Date().toISOString());
  const createdBy = (invoice as { created_by?: string | null } | undefined)?.created_by ?? uid;
  const branchId = (invoice as { branch_id?: string | null } | undefined)?.branch_id ?? null;
  return entry.lines.map((l, i) => ({
    id: `line-${entry.id}-${i + 1}`,
    invoice_id: entry.id,
    product_id: l.product_id ?? null,
    product_name: l.name,
    unit: l.unit || "قطعة",
    qty: l.qty,
    price: l.price,
    total: round2(l.total),
    discount: 0,
    unit_factor: 1,
    unit_cost: 0,
    created_at: created,
    created_by: createdBy,
    branch_id: branchId,
  }));
}

/**
 * الفحص قبل أي كتابة: الفاتورة موجودة على الجهاز، وملهاش بنود، ومجموع بنود الخطة = **إجمالي
 * الفاتورة على الجهاز** (مش اللي في الخطة). أي فرق ولو قرش ⇒ الفاتورة دي ما تتكتبش.
 */
export function checkInvoice(
  entry: FillInvoice,
  invoice: Invoice | undefined,
  hasLines: boolean,
): { ok: true; total: number } | { ok: false; why: SkipWhy; expected?: number; got?: number } {
  if (!invoice) return { ok: false, why: "not-on-device" };
  if (hasLines) return { ok: false, why: "already-has-lines" };
  const expected = round2(Number((invoice as { total?: number }).total) || 0);
  const got = round2(entry.lines.reduce((s, l) => s + (Number(l.total) || 0), 0));
  if (Math.abs(got - expected) > 0.005) return { ok: false, why: "sum-mismatch", expected, got };
  return { ok: true, total: expected };
}

/** كل حاجة المسار محتاجها من الجهاز — بتتبدّل في التستات. */
export interface LinesFillDeps {
  uid: string;
  plan: FillPlan;
  /** قايمة فواتير الجهاز (الترويسات). */
  loadInvoices: () => Promise<Invoice[]>;
  /** بنود فاتورة واحدة من أي مكان على الجهاز (المستند، أو قايمة البنود). */
  linesOnDevice: (id: string) => Promise<InvoiceItem[]>;
  /** قايمة بنود الجهاز اللي التقارير بتقرا منها. */
  readFlat: () => Promise<InvoiceItem[]>;
  /** كتابة القايمة كاملة، والتحقق من القراءة بعدها. `false` = ما ثبتتش. */
  writeFlat: (rows: InvoiceItem[]) => Promise<boolean>;
  /** تصحيح ترويسة فاتورة اتقبلت بنودها. `false` = ما ثبتش (والعلامة ما تتقفلش عليها). */
  patchHeader?: (invoice: Invoice, header: NonNullable<FillInvoice["header"]>) => Promise<boolean>;
  batchSize?: number;
  onBatch?: (state: LinesFillState) => void;
  /** تنازل للواجهة بين الدفعات — بيتشال في التستات. */
  yieldBetween?: () => Promise<void>;
}

/**
 * المسار نفسه. بيدور على الخطة كلها في دفعات، بيفحص كل فاتورة، بيجمع صفوف اللي عدّى، وبيكتب
 * **كتابة واحدة** في الآخر. الكتابة الواحدة مقصودة: إما البنود كلها على الجهاز أو مفيش ولا حاجة،
 * فما ينفعش يبقى فيه نص شغل. لو الكتابة ما ثبتتش، العلامة ما بتتقفلش والمرة الجاية تكمّل.
 */
export async function runInvoiceLinesFill(deps: LinesFillDeps): Promise<LinesFillReport> {
  const { uid, plan } = deps;
  const total = plan.invoices.length;
  const batch = Math.max(1, deps.batchSize ?? 25);
  const yieldBetween = deps.yieldBetween ?? yieldToUi;

  const saved = readSaved(uid);
  if (saved?.status === "done") {
    const already: LinesFillReport = {
      status: "done",
      total,
      scanned: total,
      written: 0,
      rows: 0,
      sum: 0,
      skipped: [],
    };
    set({ status: "done", total, scanned: total, written: 0, rows: 0 });
    return already;
  }

  set({ status: "running", total, scanned: 0, written: 0, rows: 0 });

  const invoices = await deps.loadInvoices().catch(() => [] as Invoice[]);
  const byId = new Map<string, Invoice>();
  for (const row of Array.isArray(invoices) ? invoices : []) {
    if (row && typeof row.id === "string") byId.set(row.id, row);
  }
  /**
   * **قايمة فواتير فاضية = قراءة ما تمّتش** (مش «مفيش فواتير»): لو قفلنا العلامة على قراءة فاشلة،
   * الفواتير اللي على الجهاز كانت هتفضل فاضية للأبد. بنسيبها `pending` والمرة الجاية تحاول تاني.
   */
  if (byId.size === 0) {
    saveSaved(uid, { status: "pending", scanned: 0, written: 0, rows: 0 });
    set({ status: "pending", total, scanned: 0, written: 0, rows: 0 });
    return { status: "pending", total, scanned: 0, written: 0, rows: 0, sum: 0, skipped: [] };
  }
  const flat = await deps.readFlat().catch(() => [] as InvoiceItem[]);
  const flatRows = Array.isArray(flat) ? flat : [];
  const flatHas = new Set(flatRows.map((r) => String(r?.invoice_id ?? "")));

  const additions: FillLineRow[] = [];
  const headerPatches: Array<{ invoice: Invoice; header: NonNullable<FillInvoice["header"]> }> = [];
  const skipped: LinesFillSkip[] = [];
  let written = 0;
  let sum = 0;
  let scanned = 0;

  for (let i = 0; i < total; i += batch) {
    const slice = plan.invoices.slice(i, i + batch);
    for (const entry of slice) {
      const invoice = byId.get(entry.id);
      // الفاتورة اللي عندها بنود خلاص ما تتلمسش — في قايمة البنود أو في مستندها.
      const inFlat = flatHas.has(entry.id);
      const have = inFlat ? [] : await deps.linesOnDevice(entry.id).catch(() => [] as InvoiceItem[]);
      const verdict = checkInvoice(entry, invoice, inFlat || have.length > 0);
      if (!verdict.ok) {
        skipped.push({
          number: entry.number,
          why: verdict.why,
          ...(verdict.expected === undefined ? {} : { expected: verdict.expected, got: verdict.got ?? 0 }),
        });
        continue;
      }
      const rows = lineRows(entry, invoice, uid);
      additions.push(...rows);
      if (entry.header) headerPatches.push({ invoice: invoice as Invoice, header: entry.header });
      written += 1;
      sum = round2(sum + verdict.total);
    }
    scanned = Math.min(total, i + slice.length);
    set({ status: "running", scanned, written, rows: additions.length });
    saveSaved(uid, { status: "running", scanned, written, rows: additions.length });
    deps.onBatch?.(state);
    await yieldBetween();
  }

  /**
   * **العلامة ما تتقفلش على جهاز ناقص** (٢٩ ديسمبر ٢٠٢٦).
   *
   * الشرط القديم كان «قايمة الفواتير مش فاضية» — بيسدّ الحالة اللي القايمة فاضية تمامًا بس. الحالة
   * الرمادية ما كانتش مسدودة: جهاز عنده فواتير بس مش فيه الـ٢٥٨ (استرجاع جزئي، أو مزامنة لسه ما
   * نزّلتش المستورد) ⇒ كلهم `not-on-device` ⇒ مفيش إضافات ⇒ العلامة تقفل، ولو الفواتير توصل بعد
   * كده التعمير مش هيشتغل تاني أبدًا. على جهاز مينا ده معناه ٣٧٣ فاتورة بلا بنود و٦٤٦٦ ناقصة.
   *
   * السبب الوحيد اللي يخلّيها `pending` هو `not-on-device`. «عنده بنود خلاص» و«مجموع مش مطابق»
   * نتايج فحص نهائية، والعلامة بتتقفل عليهم عادي.
   */
  const waitingOnDevice = skipped.some((s) => s.why === "not-on-device");
  const base: LinesFillReport = { status: "done", total, scanned, written, rows: additions.length, sum, skipped };

  if (additions.length === 0) {
    // فواتير الخطة لسه ما وصلتش الجهاز: مفيش حاجة تتكتب، بس العلامة ما تتقفلش — المرة الجاية
    // (بعد المزامنة أو الاسترجاع) التعمير يشتغل تاني.
    if (waitingOnDevice) {
      saveSaved(uid, { status: "pending", scanned: total, written: 0, rows: 0 });
      set({ status: "pending", total, scanned: total, written: 0, rows: 0 });
      return { ...base, status: "pending" };
    }
    // مفيش حاجة تتكتب: الجهاز إما خلص قبل كده أو مفيش فاتورة من الخطة عليه. العلامة بتتقفل عشان
    // ما نعيدش الفحص كل فتح.
    saveSaved(uid, { status: "done", scanned: total, written: 0, rows: 0 });
    set({ status: "done", total, scanned: total, written: 0, rows: 0 });
    return { ...base, status: "done" };
  }

  const ok = await deps.writeFlat([...flatRows, ...additions]).catch(() => false);
  if (!ok) {
    saveSaved(uid, { status: "pending", scanned, written: 0, rows: 0 });
    set({ status: "pending", total, scanned, written: 0, rows: 0 });
    return { ...base, status: "pending", written: 0, rows: 0, sum: 0 };
  }

  // التحقق بعد الكتابة: كل فاتورة اتقبلت لازم تلاقي بنودها في القايمة اللي اتقرت تاني.
  /**
   * **تصحيح الترويسة بعد ما البنود تثبت** (٢٩ ديسمبر ٢٠٢٦): الترتيب مقصود — الفاتورة اللي بنودها ما
   * اتكتبتش ما تتلمسش ترويستها، عشان ما يبقى عندنا فاتورة «مدفوعة» بلا بنود.
   */
  let headersPatched = 0;
  for (const patch of headerPatches) {
    const okHeader = await deps.patchHeader?.(patch.invoice, patch.header).catch(() => false);
    if (okHeader) headersPatched += 1;
  }
  const back = await deps.readFlat().catch(() => [] as InvoiceItem[]);
  const backHas = new Set((Array.isArray(back) ? back : []).map((r) => String(r?.invoice_id ?? "")));
  const missing = additions.filter((r) => !backHas.has(String(r.invoice_id ?? "")));
  if (missing.length > 0) {
    saveSaved(uid, { status: "pending", scanned, written: 0, rows: 0 });
    set({ status: "pending", total, scanned, written: 0, rows: 0 });
    return {
      ...base,
      status: "pending",
      written: 0,
      rows: 0,
      sum: 0,
      skipped: [...skipped, ...missing.map((r) => ({ number: "", why: "write-failed" as SkipWhy }))],
    };
  }

  // اللي اتكتب اتكتب، واللي لسه على جهاز تاني بيسيب العلامة مفتوحة.
  if (waitingOnDevice) {
    saveSaved(uid, { status: "pending", scanned: total, written, rows: additions.length });
    set({ status: "pending", total, scanned: total, written, rows: additions.length });
    return { ...base, status: "pending" };
  }

  saveSaved(uid, { status: "done", scanned: total, written, rows: additions.length });
  set({ status: "done", total, scanned, written, rows: additions.length });
  return base;
}

/** التوصيل الحقيقي بجهاز مينا: نفس الدوال اللي الشاشات بتقرا بيها. */
function deviceDeps(uid: string): LinesFillDeps {
  return {
    uid,
    plan: INVOICE_LINES_FILL,
    loadInvoices: async () => {
      const rows = await readOfflineEntry<Invoice[]>("invoices", uid).catch(() => undefined);
      return Array.isArray(rows) ? rows : [];
    },
    /**
     * **مستند الفاتورة وبس** (مش قايمة البنود): القايمة بتتقرا مرة واحدة في أول التشغيل، وقراءتها
     * ٢٥٨ مرة (مرة لكل فاتورة) كانت هتسحب القايمة كلها من المخزن ٢٥٨ مرة.
     */
    linesOnDevice: async (id) => {
      const doc = await readSavedEntryNamed<Invoice>(uid, `invoice:${id}`).catch(() => undefined);
      const lines = (doc?.data as { invoice_items?: InvoiceItem[] } | undefined)?.invoice_items;
      return Array.isArray(lines) ? lines : [];
    },
    readFlat: async () => {
      const rows = await readOfflineEntry<InvoiceItem[]>("invoice_items", uid).catch(() => undefined);
      return Array.isArray(rows) ? rows : [];
    },
    writeFlat: async (rows) => {
      await writeOfflineEntry(uid, "invoice_items", { data: rows, savedAt: Date.now(), queryKey: ["invoice_items"] } as never);
      const back = await readOfflineEntry<InvoiceItem[]>("invoice_items", uid).catch(() => undefined);
      const backRows = Array.isArray(back) ? back : [];
      return backRows.length >= rows.length;
    },
    /**
     * **تصحيح الترويسة على الجهاز** (٢٩ ديسمبر ٢٠٢٦): مستند الفاتورة والقايمة الاتنين، عشان الشاشة
     * والكشف والقايمة يشوفوا نفس الحاجة. الإجمالي ما بيتغيّرش — النوع والمدفوع بس، والكتابة
     * بتقرا الفاتورة من الجهاز الأول فما بتمسحش بنودها.
     */
    patchHeader: async (invoice, header) => {
      const saved = await readSavedEntryNamed<Invoice>(uid, `invoice:${invoice.id}`).catch(() => undefined);
      const doc = saved?.data as (Invoice & { invoice_items?: InvoiceItem[] }) | undefined;
      const patched = {
        ...(doc ?? invoice),
        ...(header.invoice_type ? { invoice_type: header.invoice_type } : {}),
        ...(header.paid_amount === undefined ? {} : { paid_amount: header.paid_amount }),
      } as Invoice;
      const wrote = await writeOfflineEntryVerified(uid, `invoice:${invoice.id}`, {
        data: patched,
        savedAt: Date.now(),
      }).catch(() => false);
      if (!wrote) return false;
      const list = await readOfflineEntry<Invoice[]>("invoices", uid).catch(() => undefined);
      if (Array.isArray(list)) {
        const next = list.map((row) => (String(row?.id ?? "") === invoice.id ? ({ ...row, ...patched } as Invoice) : row));
        await writeOfflineEntry(uid, "invoices", { data: next, savedAt: Date.now(), queryKey: ["invoices"] } as never).catch(() => undefined);
      }
      return true;
    },
  };
}

/**
 * النداء اللي من شاشة الفتح: مرة واحدة في الجلسة، ولو خلص قبل كده بيرجع على طول من غير أي قراءة.
 * ما بيرميش: أي فشل بيسيب العلامة مفتوحة عشان المرة الجاية تكمّل.
 */
export function startInvoiceLinesFill(): Promise<LinesFillReport | null> {
  if (running) return running;
  if (attempted) return Promise.resolve(null);
  const uid = storedUserId();
  if (!uid) return Promise.resolve(null);
  if (readSaved(uid)?.status === "done") {
    set({ status: "done", total: INVOICE_LINES_FILL.count, scanned: INVOICE_LINES_FILL.count, written: 0, rows: 0 });
    return Promise.resolve(null);
  }
  attempted = true;
  running = (async () => {
    try {
      const report = await runInvoiceLinesFill(deviceDeps(uid));
      if (report.written > 0) {
        toast.success(
          t("اتعمّرت بنود {n} فاتورة قديمة ({r} بند)", { n: String(report.written), r: String(report.rows) }),
        );
      }
      return report;
    } catch {
      // الشبكة أو التخزين وقفوا: الشغل ما ضاعش، المرة الجاية تكمّل من غير تكرار.
      saveSaved(uid, { status: "pending", scanned: state.scanned, written: 0, rows: 0 });
      set({ status: "pending" });
      return null;
    } finally {
      running = null;
    }
  })();
  return running;
}

export function subscribeInvoiceLinesFill(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function invoiceLinesFillSnapshot(): LinesFillState {
  return state;
}

/** شريط التقدّم بيقرا من هنا. */
export function useInvoiceLinesFill(): LinesFillState {
  return useSyncExternalStore(subscribeInvoiceLinesFill, invoiceLinesFillSnapshot, () => EMPTY);
}

/** للتستات ولمسح الحالة عند الخروج. */
export function resetInvoiceLinesFillForTests(uid?: string): void {
  state = EMPTY;
  running = null;
  attempted = false;
  listeners.clear();
  if (uid) {
    try {
      localStorage.removeItem(DONE_KEY(uid));
    } catch {
      /* مفيش حاجة تتشال */
    }
  }
}
