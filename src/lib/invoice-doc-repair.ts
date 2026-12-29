import { readOfflineEntry, writeOfflineEntryVerified } from "./offline-cache";
import { storedUserId } from "./auth-session";
import { getLocalDbSession } from "./local-db-session";
import { yieldToUi } from "./sync-scheduler";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **كل فاتورة على الجهاز لازم يكون لها صف مستند** (٢٩ ديسمبر ٢٠٢٦).
 *
 * البوابة استرجعت نسخة مينا على بروفايل نضيف: القايمة ١٠٬٨٣٢ فاتورة و٣٠٬٧٠٠٬٠٦٦٫٥٨ (مطابق للملف
 * بالحرف، مفيش فقد)، بس **٣٧٦ فاتورة مالهاش صف مستند** — وهم بالظبط اللي مالهاش بنود. واحدة منهم
 * (`L-CR-16729` · ٦٬٨٨٧) فتحت **صفحة فاضية تمامًا**: الفاتورة في القايمة ورصيدها محسوب، ومش بتفتح.
 *
 * السبب: الحارس اللي منع كتابة رأس بلا بنود (`InvoiceWithoutItemsError`) كان بيمنع صف المستند كله،
 * مش الحفظ بس. والحارس ده صح في مكانه — فاتورة بتتحفظ بإجمالي وبلا بنود = سطر ضايع — بس مكانه
 * **وقت الحفظ**، مش وقت كتابة مستند لفاتورة موجودة خلاص.
 *
 * الدالة دي مرة واحدة على الجهاز: كل فاتورة مالهاش `invoice:<id>` بتاخد صف مستند — ببنودها لو
 * موجودة في مرآة البنود (`invoice_items`)، أو **رأس بس** لو مالهاش بنود. بعدها الشاشة بتفتح وتقول
 * «الفاتورة دي مالهاش بنود» بدل صفحة فاضية. مفيش رقم بيتغيّر: الرأس بيتنسخ زي ما هو.
 */

export interface DocRepairState {
  status: "pending" | "done";
  at?: number;
  total?: number;
  written?: number;
  /** فواتير مالهاش بنود في أي مكان — اتكتب لها رأس بس. الشريط بيقول الرقم ده عند الخلاص. */
  headerOnly?: number;
}

export const DOC_REPAIR_KEY = (uid: string) => `invoice-doc-repair:v1:${uid}`;

export function readDocRepairState(uid: string): DocRepairState | undefined {
  try {
    const raw = localStorage.getItem(DOC_REPAIR_KEY(uid));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as DocRepairState;
    return parsed && typeof parsed.status === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function saveDocRepairState(uid: string, state: DocRepairState): void {
  try {
    localStorage.setItem(DOC_REPAIR_KEY(uid), JSON.stringify({ ...state, at: Date.now() }));
  } catch {
    /* التخزين رفض: العلامة ما تتقفلش، والمرة الجاية تحاول تاني */
  }
}

export interface DocRepairDeps {
  uid: string;
  loadInvoices: () => Promise<Invoice[]>;
  /**
   * **بنود فواتير بعينها — دفعة صغيرة** (٢٩ ديسمبر ٢٠٢٦، بند ٣ في ٤.٢٢).
   *
   * كان `loadLines: () => Promise<InvoiceItem[]>`: بند واحد لكل بنود الجهاز (٥٤٬٢٨٧ صف ≈ ٣٠ ميجا
   * على حساب سقفه ٥٠ ميجا)، ويتقرا **قبل** ما نعرف فاتورة محتاجة بنود ولا لأ. على جهاز مينا الـ٣٧٦
   * فاتورة اللي مالهاش مستند هي بالظبط اللي مالهاش بنود، فالقراءة كلها كانت تطلع صفر فايدة.
   * دلوقتي بنسأل بالمعرّفات: ٢٥ فاتورة في المرة.
   */
  linesFor: (ids: string[]) => Promise<InvoiceItem[]>;
  /** هل للفاتورة صف مستند على الجهاز؟ */
  hasDocument: (id: string) => Promise<boolean>;
  writeDocument: (invoice: Invoice, lines: InvoiceItem[]) => Promise<boolean>;
  batchSize?: number;
  yieldBetween?: () => Promise<void>;
}

export interface DocRepairReport {
  status: "pending" | "done";
  total: number;
  written: number;
  /** فواتير مالهاش بنود في أي مكان — اتكتب لها رأس بس. */
  headerOnly: number;
}

export async function runInvoiceDocRepair(deps: DocRepairDeps): Promise<DocRepairReport> {
  const total0 = readDocRepairState(deps.uid);
  if (total0?.status === "done") return { status: "done", total: total0.total ?? 0, written: 0, headerOnly: 0 };
  const invoices = await deps.loadInvoices().catch(() => [] as Invoice[]);
  const list = (Array.isArray(invoices) ? invoices : []).filter((i) => i && typeof i.id === "string");
  /**
   * **قايمة فاضية = قراءة ما تمّتش** (مش «مفيش فواتير»): لو قفلنا العلامة على قراءة فاشلة، كل فاتورة
   * توصل بعد كده هتفضل بلا مستند للأبد.
   */
  if (list.length === 0) {
    saveDocRepairState(deps.uid, { status: "pending", total: 0, written: 0, headerOnly: 0 });
    return { status: "pending", total: 0, written: 0, headerOnly: 0 };
  }

  const batch = Math.max(1, deps.batchSize ?? 25);
  const breathe = deps.yieldBetween ?? yieldToUi;
  let written = 0;
  let headerOnly = 0;

  for (let i = 0; i < list.length; i += batch) {
    // اللي ليه مستند خلاص ما بيتقراش له بنود — السؤال عن الدفعة كلها قبل أي قراءة.
    const missing: Invoice[] = [];
    for (const invoice of list.slice(i, i + batch)) {
      const already = await deps.hasDocument(invoice.id).catch(() => true);
      // ما نعرفش: نسيبه، أحسن ما نكتب فوق مستند موجود.
      if (already) continue;
      missing.push(invoice);
    }
    if (missing.length > 0) {
      const rows = await deps.linesFor(missing.map((m) => m.id)).catch(() => [] as InvoiceItem[]);
      const linesById = new Map<string, InvoiceItem[]>();
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = String(row?.invoice_id ?? "");
        if (!id) continue;
        const bucket = linesById.get(id);
        if (bucket) bucket.push(row);
        else linesById.set(id, [row]);
      }
      for (const invoice of missing) {
        const lines = linesById.get(invoice.id) ?? [];
        const ok = await deps.writeDocument(invoice, lines).catch(() => false);
        if (!ok) continue;
        written += 1;
        if (lines.length === 0) headerOnly += 1;
      }
    }
    saveDocRepairState(deps.uid, { status: "pending", total: list.length, written, headerOnly });
    await breathe();
  }

  saveDocRepairState(deps.uid, { status: "done", total: list.length, written, headerOnly });
  return { status: "done", total: list.length, written, headerOnly };
}

/** التوصيل الحقيقي: نفس القراءة والكتابة اللي الشاشات بتستخدمها. */
/**
 * **الترميم الشامل متوقف** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد: «اقتل الترميم الشامل»).
 *
 * كان بيمشي على **كل** فواتير الجهاز (٢١٬٥٠٨) ويكتب مستند لكل واحدة: ٣٫٥ فاتورة/ثانية ⇒ ~١٫٧ ساعة،
 * وقمة ذاكرة ٧١٣ ميجا. وكمان أول مشتبه في الفواتير اللي طلعت بلا بنود (كتابة نسخة فوق السليمة).
 *
 * الترميم بقى **للفاتورة اللي بتتفتح بس** (`ensureInvoiceDocument` في مسار الفتح)، وعند الطلب.
 * الدالة دي بترجع `null` دايمًا، ومفيش أي مكان بيناديها بعد ما اتشالت من طابور بدء التشغيل.
 */
export async function startInvoiceDocRepair(): Promise<DocRepairReport | null> {
  return null;
}

/** التنفيذ القديم — متساب للمرجع بس، ومش بيتنادى. */
async function startInvoiceDocRepairLegacy(): Promise<DocRepairReport | null> {
  const uid = storedUserId();
  if (!uid) return null;
  if (readDocRepairState(uid)?.status === "done") return null;
  return runInvoiceDocRepair({
    uid,
    loadInvoices: async () => {
      const rows = await readOfflineEntry<Invoice[]>("invoices", uid).catch(() => undefined);
      return Array.isArray(rows) ? rows : [];
    },
    /**
     * البنود من قاعدة الجهاز بالمعرّفات (`linesForInvoices` على الفهرس `i_line_inv`) — مش من
     * القايمة المسطّحة اللي بتتفكّ كلها في الذاكرة.
     */
    linesFor: async (ids) => {
      const client = await getLocalDbSession(uid)
        .client()
        .catch(() => null);
      if (!client) return [];
      const rows = await client
        .request<Array<Record<string, unknown>>>({ kind: "linesForInvoices", ids })
        .catch(() => []);
      return (Array.isArray(rows) ? rows : []) as unknown as InvoiceItem[];
    },
    hasDocument: async (id) => {
      const doc = await readOfflineEntry<Invoice>(`invoice:${id}`, uid).catch(() => undefined);
      return !!doc;
    },
    writeDocument: (invoice, lines) =>
      writeOfflineEntryVerified(uid, `invoice:${invoice.id}`, {
        data: { ...invoice, invoice_items: lines } as Invoice,
        savedAt: Date.now(),
      }).catch(() => false),
  });
}
