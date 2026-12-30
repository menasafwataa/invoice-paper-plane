import { recordDiag } from "@/lib/diagnostics";
import { clearDbFile } from "./local-db-file";
import { createLocalDbClient, type LocalDbClient } from "./local-db-client";
import { dbWriteSeq, setDbWriteSink } from "./db-write-through";
import { canonicalPartyMap, canonicalPartyKey } from "./balance-keys";
import type { Payment } from "./types";
import { markLocalDbBlocked } from "./local-db-flags";
import { logBoundaryError } from "./boundary-log";
import { noteMissingDeviceCopy } from "./invoice-cache";
import { readDeviceIndexSnapshot, readDeviceSnapshot } from "./local-db-migrate";
import type { SnapshotForDb } from "./local-db";
import type { Invoice } from "./types";
import { paymentDeleteDelta, paymentUpdateDelta } from "./balance-overlay";

/**
 * **قاعدة الجهاز للجلسة الواحدة** (٢٠ ديسمبر ٢٠٢٦): كل شاشة هتقرا من القاعدة بتشترك في نفس البناء —
 * بناء واحد للجلسة، مش بناء لكل شاشة.
 *
 * البناء بياخد ~٨٢٤ مللي على بيانات مينا، فمش بيتعمل في مسار أول رسم: الشاشة بتسأل، بتاخد `null`
 * وبتكمل بالطريقة القديمة (الذاكرة)، ولما البناء يخلص الشاشة بتبدّل للقاعدة في الرسم اللي بعده.
 * يعني التحويل التدريجي ما بيوقّفش شاشة، والشاشة اللي لسه على الذاكرة شغالة زي ما هي.
 */
export interface LocalDbSession {
  /** البناء الحالي (أو اللي خلص) — نفس الـpromise لأي شاشة تطلب في نفس الوقت. */
  client(): Promise<LocalDbClient | null>;
  /** العميل لو البناء خلص فعلًا، من غير انتظار. */
  current(): LocalDbClient | null;
}

let session: {
  userId: string;
  promise: Promise<LocalDbClient | null>;
  client: LocalDbClient | null;
  /**
   * **القاعدة تصلح تحسب الأرصدة؟** (٢٧ ديسمبر ٢٠٢٦): بتتعلّم أيوة بس لو مجموع كل طرف فيها طابق
   * `deviceBalancesFor` على نفس النسخة بالقرش، ومفيش كتابة حصلت في وسط البناء. غير كده `null`،
   * والشاشات تكمل من الذاكرة زي الأول.
   */
  balancesTrusted: boolean;
  /** سلسلة كتابات القاعدة: أي قراءة بتستنى اللي قبلها، فمفيش رقم قديم لحظة. */
  writes: Promise<void>;
  /**
   * **الكتابات اللي جت قبل ما القاعدة تخلص بناء** (٢٨ ديسمبر ٢٠٢٨، دليل مينا: فاتورة حفظها بنفسه
   * والشاشة قالت «الفاتورة مش موجودة على الجهاز»).
   *
   * البناء بياخد ثانية تقريبًا (`readDeviceSnapshot` + `client.init`)، وأي حفظ في التانية دي كان
   * بيروح على الفاضي في السكوت: الكاش اتكتب، والقاعدة لأ، والقايمة اللي بتقرا من القاعدة ما لاقتهاش.
   * بقى بيتخزن ويتطبّق أول ما البناء يخلص، بنفس ترتيبه.
   */
  pending: Array<{ kind: "write" | "delete"; name: string; data?: unknown }>;
} | null = null;

/**
 * **القاعدة بتتقفل بعد سكون** (٢٨ ديسمبر ٢٠٢٦، قياس الذاكرة على بيانات مينا: الرئيسية ٧٢٫٥ ميجا ·
 * الأصناف ٥٩٫٨ · التقارير ٦٤٫٩ بعد ما تستقر، والسقف ٥٠).
 *
 * قاعدة sql.js بتشيل نسخة كاملة من الفواتير والبنود في ذاكرة WASM وبتفضل حيّة طول الجلسة — دي
 * النسخة التانية بعد كاش المخزن. لما مفيش قراءة ٢٠ ثانية، بنقفلها ونفضّي المؤشر: الذاكرة ترجع،
 * وأول قراءة بعدها بتبنيها تاني من المخزن (نفس تكلفة أول فتح ~ثانية، ومش بتخسر حاجة — المخزن هو
 * المصدر). مفيش إغلاق وفيه كتابة قاعدة ماشية أو بناء لسه شغال.
 *
 * **الرقم ٥ ثواني مش ٢٠** (٢٨ ديسمبر ٢٠٢٦): قياس حجم البيانات على ملف مينا (١٠٬٨٣١ فاتورة · ٥٤٬٢٨٧
 * بند) طلع **١٥٫٥ ميجا** كملف SQLite — يعني القاعدة في ذاكرة WASM هي أكبر ماسك للذاكرة، مش
 * المصفوفات (٣٫١ + ٩٫١ ميجا). و٢٠ ثانية سكون معناها إن المؤقت بيترجع مع كل قراءة، والشاشات بتقرا
 * طول ما هو شغال، فالإغلاق ما كانش بيحصل أصلًا في القياس.
 *
 * القاعدة اللي بيحكم بيها مينا: **الذاكرة تحت ٥٠، وكل شاشة تحت ثانية**. فـ٥ ثواني هي المحاولة
 * المقيسة: البوابة بتقيس الذاكرة والتنقل على نفس البناء. لو أي تنقل عدّى الثانية بسبب إعادة بناء
 * القاعدة، الرقم ده يترجع ويتقفل على `visibilitychange` بس (إعادة البناء وهو مش مستني).
 */
/**
 * **الإغلاق بيحصل والتطبيق رايح للخلفية، مش بعد سكون** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على
 * `c49a227e`).
 *
 * التجربة الأولى كانت إغلاق بعد ٢٠ ثانية سكون، والتانية بعد ٥ ثواني. الأرقام: الرئيسية ٦٥٫٧ ·
 * التقارير ٥٩٫٩ · **الأصناف ١٢٣٫٨** — الأصناف كانت ٥٩٫٥ على إغلاق الـ٢٠ ثانية، فقصر السكون
 * **ضاعف** الذاكرة بدل ما ينقصها. السبب إن الشاشة اللي بتقرا كل شوية بتخلي المؤقت يرجع، ومع ٥ ثواني
 * القاعدة بتتبني وتتقفل مرارًا في الجلسة الواحدة، وكل بناء بيحجز نسخة WASM جديدة قبل ما القديمة
 * تتحرر. بناء القاعدة ما بيكلّف وقت ظاهر (أول شاشة بعد الإغلاق ١٬١٥٩–١٬٢٣٧ مللي، والدافئ
 * ١٬٠٥٨–١٬١٩٧) — بس الذاكرة هي اللي بتدفع التمن.
 *
 * فالقاعدة دلوقتي: **إغلاق واحد، لما التطبيق يروح للخلفية** (`visibilitychange` و`hidden`). إعادة
 * البناء بتحصل وهو مش مستني على حاجة، والذاكرة وهي شغال تفضل محجوزة — وده الثمن المقبول، لأن
 * الاثنين اللي بيحكموا: **الذاكرة تحت ٥٠ والتنقل تحت ثانية**، ومفيش قياس بيقول إن إغلاق متكرر
 * بيحقق أي واحد منهم.
 */
let hiddenHooked = false;
let hookedFor: string | null = null;
function closeSessionNow(): void {
  const current = session;
  if (!current) return;
  void current.writes
    .catch(() => undefined)
    .then(() => {
      if (session !== current) return;
      session = null;
      setDbWriteSink(null);
      try {
        current.client?.close?.();
      } catch {
        /* القاعدة اتقفلت خلاص */
      }
    });
}
function scheduleIdleClose(userId: string): void {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (hiddenHooked && hookedFor === userId) return;
  if (!hiddenHooked) {
    hiddenHooked = true;
    document.addEventListener("visibilitychange", () => {
      // الظهور مش بيعمل حاجة: أول قراءة بعد الرجوع بتبني القاعدة من المخزن زي أول فتح.
      if (document.hidden) closeSessionNow();
    });
  }
  hookedFor = userId;
}

/**
 * **تسجيل مؤقّت: هل الجلسة اتكوّنت، وبأي بيانات** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد بعد ما البوابة شافت
 * `not-trusted` و`hasSession:false` طول ٦٠ ثانية). السطر هنا بيقول الجلسة اتنادت ولا لأ، بـuserId إيه،
 * والـsnapshot فيه كام صف، ولو فشل البناء فالسبب. ما بيغيّرش أي سلوك.
 */
const notedDbSession = new Set<string>();
function noteDbSession(tag: string, extra: Record<string, unknown> = {}): void {
  try {
    const key = `${tag}:${JSON.stringify(extra).slice(0, 200)}`;
    if (notedDbSession.has(key)) return;
    notedDbSession.add(key);
    console.log(`[db-session] ${tag} ${JSON.stringify(extra)}`);
    recordDiag(`db-session:${tag}`, extra);
  } catch {
    /* التسجيل ما يكسرش حاجة */
  }
}

export function getLocalDbSession(userId: string, opts: { snapshot?: SnapshotForDb } = {}): LocalDbSession {
  noteDbSession("called", { userId, hasSession: !!session, sameUser: session?.userId === userId });
  if (!userId) {
    noteDbSession("no-user", {});
    return { client: async () => null, current: () => null };
  }
  if (!session || session.userId !== userId) {
    const started: NonNullable<typeof session> = {
      userId,
      client: null,
      promise: Promise.resolve(null),
      balancesTrusted: false,
      writes: Promise.resolve(),
      pending: [],
    };
    started.promise = (async () => {
      try {
        // العدّاد قبل النسخة: لو اتغيّر لحد ما البناء يخلص، القاعدة ما بتتعتمدش للأرصدة.
        const seqBefore = dbWriteSeq();
        /**
         * **صفوف لسه مستنية تتكتب في القوايم تتكتب قبل بناء القاعدة** (٢٨ ديسمبر ٢٠٢٦، بوابة على
         * `ae80f79a`: فاتورة اتحفظت وظهرت في القايمة (١٠٬٨٣٢ مستند) بينما **جدول `invoices` فضل
         * ١٠٬٨٣١** — فأي تقرير بيقرا من القاعدة ما شافش الفاتورة).
         *
         * القاعدة بتتبني من **القوايم** (`readDeviceSnapshot` بتقرا `invoices`)، والصف الجديد بيبقى
         * في قايمة مؤجلة لحد دورة الكتابة. لو البناء حصل قبل الدورة، الصف ما بيدخلش القاعدة أبدًا.
         * النداء ده بيفرّغ القايمة المستنية الأول (وبيرجع فورًا لو مفيش حاجة مستنية، فهو رخيص).
         */
        try {
          const { flushPendingLocalInvoices } = await import("./invoice-cache");
          await flushPendingLocalInvoices();
        } catch {
          // مفيش حاجة مستنية أو القوايم مش متاحة: البناء بيكمّل باللي في المخزن.
        }
        // النسخة بتتقرا مرة واحدة، والبناء بيحصل من نفس النسخة اللي الشاشات شايفاها.
        /**
         * **بناء الفهرس من إسقاط** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد): بلا بنود وبلا `payload`، لأن
         * الشاشات بتقرا من القاعدة تجميعات وأرقام مش مستندات. المستند يُفتح من الجهاز.
         */
        const snapshot = opts.snapshot ?? (await readDeviceIndexSnapshot());
        noteDbSession("snapshot", {
          lean: snapshot.lean === true,
          invoices: (snapshot.invoices ?? []).length,
          payments: (snapshot.payments ?? []).length,
          customers: (snapshot.customers ?? []).length,
          suppliers: (snapshot.suppliers ?? []).length,
          products: (snapshot.products ?? []).length,
        });
        const startedAt = Date.now();
        const client = createLocalDbClient();
        await client.init(snapshot, { userId });
        started.client = client;
        noteDbSession("built", { ms: Date.now() - startedAt, invoices: (snapshot.invoices ?? []).length });
        /**
         * **القاعدة بتتكتب مع الكاش** (٢٧ ديسمبر ٢٠٢٦): بعد ما القاعدة تتبني، أي حفظ أو تعديل أو حذف
         * بيوصلها في نفس اللحظة. لو القاعدة لسه ما اتبنتش، `started.client` بيفضل null والبلاغ بيروح
         * على الفاضي — والحفظ ما بيتأثرش.
         */
        setDbWriteSink((event) => {
          if (event.userId !== userId) return;
          // القاعدة لسه بتتبني: الكتابة بتتحفظ وتتطبّق أول ما تخلص — مش تروح على الفاضي.
          if (!started.client) {
            started.pending.push({ kind: event.kind, name: event.name, data: event.data });
            if (started.pending.length > 500) started.pending.shift();
            return;
          }
          const client = started.client;
          started.writes = started.writes.then(() => applyDbWrite(client, event, userId)).catch(() => undefined);
        });
        /**
         * **بوّابة التطابق عند كل فتحة** (٢٧ ديسمبر ٢٠٢٦): الأرصدة ما بتتقريش من القاعدة غير لما
         * مجموع كل طرف فيها يطابق `deviceBalancesFor` على نفس النسخة، وما يكونش فيه حفظ حصل في وسط
         * البناء. الفحص ده بيكلّف مِلّي ثانية واحدة مرة في الجلسة، وثمنه إن رقم غلط ما يوصلش للشاشة.
         */
        started.balancesTrusted = await balancesMatch(client, snapshot, seqBefore);
        noteDbSession("trusted", { trusted: started.balancesTrusted });
        // اللي حفظه في وسط البناء بيتطبّق دلوقتي — بعد بوّابة التطابق، عشان المقارنة تفضل على النسخة.
        const queued = started.pending.splice(0);
        for (const event of queued) {
          started.writes = started.writes.then(() => applyDbWrite(client, event, userId)).catch(() => undefined);
        }
        return client;
      } catch (e) {
        noteDbSession("failed", { error: String((e as Error)?.message ?? e), name: String((e as Error)?.name ?? "") });
        await markLocalDbBlocked(userId, { reason: "error" }).catch(() => undefined);
        return null;
      }
    })();
    session = started;
  }
  const mine = session;
  scheduleIdleClose(userId);
  return { client: () => mine.promise, current: () => mine.client };
}

/** أول صفحة فواتير من القاعدة، أو null لو البناء لسه ما خلصش. */
export async function firstPageFromDb(userId: string, limit = 50): Promise<Invoice[] | null> {
  const client = getLocalDbSession(userId).current();
  if (!client) return null;
  return client.request<Invoice[]>({ kind: "page", offset: 0, limit });
}

/**
 * **صفحة فواتير بالترتيب الرسمي، للتصدير والبحث** (٣٠ ديسمبر ٢٠٢٦): التصدير كان بيمشي على القايمة
 * الكاملة في الرام (١٠٬٨٣٢ فاتورة) عشان يكتب ملف. دلوقتي بيلف على صفحات من القاعدة — نفس الترتيب
 * بالحرف (`pageInvoices`)، والذاكرة بتفضل بحجم صفحة واحدة.
 */
export async function invoicePageFromDb(userId: string, offset: number, limit = 500): Promise<Invoice[] | null> {
  const client = getLocalDbSession(userId).current();
  if (!client) return null;
  return client.request<Invoice[]>({ kind: "page", offset, limit });
}

/** إجمالي عدد الفواتير في القاعدة، أو null لو البناء لسه ما خلصش. */
export async function invoiceCountFromDb(userId: string): Promise<number | null> {
  const client = getLocalDbSession(userId).current();
  if (!client) return null;
  return client.request<number>({ kind: "count" });
}

export function resetLocalDbSessionForTests(): void {
  session = null;
}

/**
 * **بعد استرجاع كامل، قاعدة الجهاز القديمة بتتقفل** (٢٨ ديسمبر ٢٠٢٦).
 *
 * القاعدة بتتبني من نسخة وقت فتح البرنامج، وكتابة القايمة عليها بتضيف الناقص بس (`applyDbWrite`) —
 * فصف موجود بقيم قديمة بيفضل بقيمه القديمة، والأرصدة بتتحسب منه. استرجاع استبدل البيانات يعني القاعدة
 * دي مش الواقع. بنفصلها: `current()` بترجع null، والقراءة بترجع للكاش المسترجع (نفس قاعدة «null يعني
 * رجوع للطريق القديم»)، والبناء الجاي بيحصل من الملف المسترجع.
 */
export function dropLocalDbSessionForRestore(userId: string): void {
  if (session && session.userId !== userId) return;
  session = null;
  setDbWriteSink(null);
  /**
   * **ملف القاعدة المحفوظ بيتشال مع الاسترجاع** (٣٠ ديسمبر ٢٠٢٦): بعد الاسترجاع القاعدة اللي على
   * القرص مش الواقع. لو ما اتشالش، الفتحة الجاية تفتح الملف القديم وترجّع أرقام قبل الاسترجاع.
   * المسح مش شرط للصحة (البناء من المرايا بيحصل لو الملف مش موجود)، بس بيمنع الاعتماد على ملف ميت.
   */
  void clearDbFile(userId).catch(() => undefined);
}

/**
 * **تطبيق كتابة الكاش على القاعدة** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الأسماء اللي بتيجي من `offline-cache`:
 * - `invoice:<id>` — صف مستند واحد: بيتحفظ أو بيتشال.
 * - `payments` — القايمة كلها بتتكتب مع حفظ السند، فبنضيف اللي مش موجود بس.
 * - `invoices` / `invoices_full` — القايمة كلها: نفس الحكاية (اللي مش موجود بس).
 * - أي اسم تاني (أطراف، أصناف، إعدادات) مش من شغل الأرصدة هنا، وبيتم تجاهله.
 *
 * مفتاح الطرف بيتحسب بـ`canonicalPartyMap` على صفوف الأطراف اللي على الجهاز — نفس الدالة اللي
 * `balancesOfParties` بيمشي عليها، فمستند بمعرّف بديل بيقع على صف طرفه في القاعدة كمان.
 */
async function applyDbWrite(
  client: LocalDbClient,
  event: { kind: "write" | "delete"; name: string; data?: unknown },
  userId = "",
): Promise<void> {
  const name = event.name;
  try {
    if (name.startsWith("invoice:")) {
      const id = name.slice("invoice:".length);
      if (event.kind === "delete") {
        await client.request({ kind: "deleteInvoice", id });
        return;
      }
      const row = event.data as { id?: string; invoice_items?: unknown; items?: unknown } | undefined;
      if (!row || !row.id) return;
      // **البنود بتروح مع الرأس** (٢٩ ديسمبر ٢٠٢٦): صف المستند `invoice:<id>` فيه `invoice_items`،
      // وكان بيتبعت الرأس بس — فالقاعدة تبقى فاتورة بلا بنود و`deviceInvoice` يرجّع فاضية.
      const lines = Array.isArray(row.invoice_items)
        ? (row.invoice_items as Array<Record<string, unknown>>)
        : Array.isArray(row.items)
          ? (row.items as Array<Record<string, unknown>>)
          : undefined;
      await client.request({ kind: "upsertInvoice", row: row as never, partyKey: await partyKeyFor(row as never), ...(lines ? { lines } : {}) });
      await guardWritten(client, userId, "invoices", [String(row.id)]);
      return;
    }
    if (name.startsWith("payment:")) {
      // حذف سند واحد بمعرّفه — مش بقص قايمة.
      const id = name.slice("payment:".length);
      if (event.kind === "delete" && id) await client.request({ kind: "deletePayment", id });
      return;
    }
    if (name === "payments" || name.startsWith("payments:")) {
      if (event.kind === "delete") return;
      const rows = Array.isArray(event.data) ? (event.data as Payment[]) : [];
      // قايمة فاضية = كل السندات اتشالت (الحذف بيكتب القايمة من غير الصف) — مش «قراءة فاشلة».
      if (!Array.isArray(event.data)) return;
      const ids = rows.map((r) => String(r?.id ?? "")).filter(Boolean);
      const missing = (await client.request<string[]>({ kind: "missingPayments", ids })) ?? [];
      /**
       * **الصف الموجود اللي عموده مش مطابق بيتكتب تاني** (٢٩ ديسمبر ٢٠٢٦): التعديل على سند وصل خلاص
       * ما كانش بيلمس القاعدة (بتحدّث الناقص بس)، فـ`voucher_delta` يفضل رقم السند القديم للأبد —
       * S-16693 (٢٬٩٣٧٫٢٧ ← ٤٬٠٢١٫٦٣) والقايمة ناقصة ١٬٠٨٤٫٣٦ بالظبط.
       */
      const changed =
        (await client.request<string[]>({ kind: "changedPayments", rows: rows as unknown as Array<Record<string, unknown>> })) ?? [];
      const wanted = new Set([...missing, ...changed]);
      for (const row of rows) {
        if (!wanted.has(String(row?.id ?? ""))) continue;
        await client.request({ kind: "upsertPayment", row, partyKey: await partyKeyFor(row as never) });
      }
      /**
       * **مفيش قص للقايمة خالص** (٢٨ ديسمبر ٢٠٢٦، قرار المراجع: «شيل المسح خالص… الحذف بمعرّف، مش
       * بقص القايمة»).
       *
       * `prunePayments` كان بيشيل أي سند مش في القايمة اللي اتكتبت. أي قايمة **جزئية** (صفحة، فترة،
       * قايمة لسه بتنزّل) كانت بتمسح سندات حقيقية من القاعدة — القايمة تقرا رصيد ناقص السندات والكشف
       * يطلع صح (شنودة ادور: ١٦٣٬٢٩٠ في القايمة و١٢٬٢٣٣ في الكشف)، ومحمود عليان ٢٬٦٢٩٬٧٩٥ بدل
       * ١٢٢٬٩٩١. الحذف بقى **بالمعرّف**: اللي بيمسح سند بيسجّل معرّفه في `db-payments-deleted`،
       * والقاعدة بتشيله هو بس.
       */
      await deleteMarkedPayments(client, userId);
      await guardWritten(client, userId, "payments", [...wanted]);
      // آخر طول قايمة اتكتبت — الفحص عند القراءة بيقارن بيه (شوف `localDbBalances`).
      try {
        /**
         * **أكبر قايمة اتكتبت، مش آخرها** (٢٨ ديسمبر ٢٠٢٦، فرق رصيد محمود فؤاد: ٥٠٠ في القايمة
         * و٢٬٣٦٠٫٠٢ في الكشف). العدّاد كان بيتكتب من **آخر** قايمة اتكتبت — ولو آخر واحدة كانت
         * مقطوعة (٥٠٠)، الفحص عند القراءة بيقارن القاعدة بالـ٥٠٠ ويعدّي، والقاعدة الناقصة تبقى
         * «معتمدة» والشاشة تقرا منها رقم ناقص. القاعدة لازم تكون على الأقل بطول أكبر قايمة شفناها.
         */
        const prev = Number(localStorage.getItem(`db-payments-count:v1:${userId}`)) || 0;
        localStorage.setItem(`db-payments-count:v1:${userId}`, String(Math.max(prev, rows.length)));
      } catch {
        /* التخزين رفض: الفحص بيتشال، والكتابة ما بتتأثرش */
      }
      return;
    }
    if (name === "invoices" || name === "invoices_full" || name.startsWith("invoices:") || name.startsWith("invoices_full:")) {
      if (event.kind === "delete") return;
      const rows = Array.isArray(event.data) ? (event.data as Array<{ id?: string }>) : [];
      if (!rows.length) return;
      const ids = rows.map((r) => String(r?.id ?? "")).filter(Boolean);
      const missing = (await client.request<string[]>({ kind: "missingInvoices", ids })) ?? [];
      /** نفس القاعدة للفواتير: تعديل فاتورة وصلت يعيد حساب `party_effect` في نفس الكتابة. */
      const changed =
        (await client.request<string[]>({ kind: "changedInvoices", rows: rows as unknown as Array<Record<string, unknown>> })) ?? [];
      const wanted = new Set([...missing, ...changed]);
      for (const row of rows) {
        if (!wanted.has(String(row?.id ?? ""))) continue;
        const withLines = row as { invoice_items?: unknown };
        const lines = Array.isArray(withLines.invoice_items)
          ? (withLines.invoice_items as Array<Record<string, unknown>>)
          : undefined;
        await client.request({ kind: "upsertInvoice", row: row as never, partyKey: await partyKeyFor(row as never), ...(lines ? { lines } : {}) });
      }
      await guardWritten(client, userId, "invoices", [...wanted]);
      // آخر طول قايمة فواتير اتكتبت — نفس فحص السندات عند القراءة (شوف `localDbBalances`).
      try {
        // نفس القاعدة: أكبر قايمة فواتير اتكتبت، مش آخرها (شوف تعليق السندات فوق).
        const prev = Number(localStorage.getItem(`db-invoices-count:v1:${userId}`)) || 0;
        localStorage.setItem(`db-invoices-count:v1:${userId}`, String(Math.max(prev, rows.length)));
      } catch {
        /* التخزين رفض: الفحص بيتشال */
      }
    }
  } catch {
    /* القاعدة تحسين للسرعة: أي فشل هنا ما بيوقفش حفظ */
  }
}

/**
 * **حارس الكتابة** (٢٨ ديسمبر ٢٠٢٦، طلب المراجع: «بعد أي كتابة اقرا الصف تاني وقارنه باللي كتبته.
 * لو مش موجود ⇒ خطأ ظاهر، مش تكمّل صامت»).
 *
 * الكتابة في القاعدة كانت بتبلع أي فشل (`catch {}` على مستوى الدالة): الصف يتحفظ في الكاش، والقاعدة
 * تفضل ناقصاه، والقايمة اللي بتقرا من القاعدة تقول «الفاتورة مش موجودة على الجهاز». بقى بعد كل
 * كتابة فيه سؤال واحد: الصف موجود فعلًا؟ اللي مش موجود بيتسجّل في سجل الأخطاء، وفاتورة بتاخد شارة
 * «نسخة الجهاز ناقصة» اللي شاشة الفواتير بتعرضها.
 */
async function guardWritten(
  client: LocalDbClient,
  userId: string,
  table: "invoices" | "payments",
  ids: string[],
): Promise<void> {
  const wanted = ids.filter(Boolean);
  if (wanted.length === 0) return;
  try {
    const missing =
      (await client.request<string[]>({
        kind: table === "invoices" ? "missingInvoices" : "missingPayments",
        ids: wanted,
      })) ?? [];
    for (const id of missing.slice(0, 20)) {
      if (table === "invoices" && userId) noteMissingDeviceCopy(userId, id);
      logBoundaryError(new Error(`db write guard: ${table} ${id} not in device db`), `db-write-guard:${table}:${id}`);
    }
  } catch (e) {
    logBoundaryError(e, `db-write-guard:${table}`);
  }
}

/** مفاتيح السندات اللي اتشالت بالمعرّف — بتتطبّق على القاعدة أول ما تبقى جاهزة. */
const deletedPaymentsKey = (userId: string) => `db-payments-deleted:v1:${userId}`;

/** بينفّذ الحذف المؤجّل: كل معرّف اتسجّل بيتشال من القاعدة، وبعدها القايمة بتتفضّى. */
async function deleteMarkedPayments(client: LocalDbClient, userId: string): Promise<void> {
  if (!userId) return;
  let ids: string[] = [];
  try {
    const raw = JSON.parse(localStorage.getItem(deletedPaymentsKey(userId)) ?? "[]") as string[];
    ids = Array.isArray(raw) ? raw.filter(Boolean) : [];
  } catch {
    ids = [];
  }
  if (ids.length === 0) return;
  for (const id of ids) {
    await client.request({ kind: "deletePayment", id });
  }
  try {
    localStorage.removeItem(deletedPaymentsKey(userId));
  } catch {
    /* التخزين رفض: الحذف اتنفّذ، والقايمة هتتفضّى في الدورة الجاية */
  }
}

/** مفتاح الطرف لصف مستند/سند — من صفوف الأطراف اللي على الجهاز. */
async function partyKeyFor(row: { party_id?: string | null }): Promise<string | null> {
  if (!row?.party_id) return null;
  try {
    const { readAll } = await import("./read-all");
    const parties = (await readAll("parties")) as never[];
    return canonicalPartyKey(canonicalPartyMap(parties as never), row.party_id);
  } catch {
    return row.party_id;
  }
}

/**
 * **بوّابة التطابق** (٢٧ ديسمبر ٢٠٢٦): القاعدة تصلح تحسب الأرصدة بس لو رقمها = رقم الشاشة.
 *
 * المقارنة على **كل طرف**، بالقرش، بين:
 * - `partyBalancesExactSql` جوه القاعدة، و
 * - `deviceBalancesFor` على نفس النسخة اللي القاعدة اتبنت منها (نفس دالة `balancesOfParties`).
 *
 * وأي كتابة حصلت في وسط البناء (`dbWriteSeq` اتغيّر) = القاعدة متأخرة عن الواقع ⇒ مش معتمدة.
 */

/**
 * **تسجيل مؤقّت: ليه `localDbBalances` رجّعت `null`** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد بعد ما الرقم القاطع
 * ورّى إن الرئيسية بتقرا من `documents` من الثانية الأولى: `dbKeys: 0` و`uncovered: 0`).
 *
 * الهدف: نعرف السبب **باسمه** بدل التخمين — من غير ما نغيّر أي سلوك. السطر بيطلع مرة واحدة لكل سبب
 * في الجلسة، عشان ما يغرقش الكونسول.
 */
const notedDbNull = new Set<string>();
function noteDbNull(reason: string, extra: Record<string, unknown> = {}): void {
  try {
    const key = `${reason}:${JSON.stringify(extra).slice(0, 120)}`;
    if (notedDbNull.has(key)) return;
    notedDbNull.add(key);
    console.log(`[db-balances] null: ${reason} ${JSON.stringify(extra)}`);
    recordDiag(`db-balances:null:${reason}`, extra);
  } catch {
    /* التسجيل ما يكسرش حاجة */
  }
}

async function balancesMatch(client: LocalDbClient, snapshot: SnapshotForDb, seqBefore: number): Promise<boolean> {
  try {
    const rows = (await client.request<Array<{ key: string; balance: number }>>({ kind: "balancesExact" })) ?? [];
    const sql = new Map(rows.map((r) => [r.key, Number(r.balance) || 0]));
    const { deviceBalancesFor } = await import("./party-balances");
    const { tagParties } = await import("./balance-keys");
    const js = deviceBalancesFor(
      tagParties(snapshot.customers ?? [], snapshot.suppliers ?? []) as never,
      (snapshot.invoices ?? []) as never,
      (snapshot.payments ?? []) as never,
    );
    if (dbWriteSeq() !== seqBefore) {
      noteDbNull("write-during-build", { seqBefore, now: dbWriteSeq() });
      return false;
    }
    const cents = (n: number | undefined) => Math.round((n ?? 0) * 100) / 100;
    const keys = new Set<string>([...js.keys(), ...sql.keys()]);
    for (const key of keys) {
      if (cents(js.get(key)) !== cents(sql.get(key))) {
        noteDbNull("sql-vs-js-mismatch", { key, sql: cents(sql.get(key)), js: cents(js.get(key)), parties: keys.size });
        return false;
      }
    }
    return true;
  } catch (e) {
    noteDbNull("match-threw", { error: String((e as Error)?.message ?? e) });
    return false;
  }
}

/**
 * **أرصدة الأطراف من قاعدة الجهاز** — أو `null` لو القاعدة مش جاهزة أو مش معتمدة.
 *
 * بتستنى أي كتابة قاعدة لسه ماشية الأول، فالصف اللي اتكتب من ثانية بيتحسب. الشاشة اللي بتاخد `null`
 * بتكمل على الذاكرة زي الأول — يعني التوصيل ده ما بيقدرش يخلي رقم يختفي.
 */
export async function localDbBalances(userId: string): Promise<Map<string, number> | null> {
  const current = session;
  if (!current || current.userId !== userId || !current.client || !current.balancesTrusted) {
    noteDbNull("not-trusted", {
      hasSession: !!current,
      sameUser: current?.userId === userId,
      hasClient: !!current?.client,
      trusted: !!current?.balancesTrusted,
    });
    return null;
  }
  /**
   * **وفيه حاجة في الطابور ⇒ مفيش قاعدة** (٢٧ ديسمبر ٢٠٢٦): مستند اتحفظ ولسه ما اتكتبش كصف مستند
   * على الجهاز موجود في الذاكرة (بـ`withPendingRows`) ومش في القاعدة. الرقم لازم يبقى واحد، فبنرجع
   * للذاكرة لحد ما الطابور يفضى — والقاعدة بتبقى هي المصدر بعد كده.
   */
  const client = current.client;
  await current.writes.catch(() => undefined);
  try {
    const rows = (await client.request<Array<{ key: string; balance: number }>>({ kind: "balancesExact" })) ?? [];
    if (rows.length === 0) {
      noteDbNull("empty-sql-balances", {});
      return null;
    }
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.key, Number(row.balance) || 0);
    /**
     * **الطابور فوق أرصدة القاعدة — للأطراف اللي الطابور لمسها بس** (٢٨ ديسمبر ٢٠٢٦).
     *
     * كان: أي عنصر في الطابور ⇒ `null` ⇒ الشاشة ترجع تحمّل **كل** الفواتير والسندات في الرام
     * (~٣٠ ميجا على مخزن مينا). وده كان بيخلّي الرقمين المختلفين لنفس المورد يعيشوا: الكارت من
     * المستندات والكشف من الطابور.
     *
     * والقاعدة اللي بنمشي عليها: الكتابة على المخزن بتوصل القاعدة **وقت الكتابة** (`applyDbWrite`)،
     * فاللي في القاعدة أصلاً ما بيتحسبش تاني. اللي ناقص من القاعدة هو بس:
     * - سند/فاتورة لسه في الطابور ومعرّفه **مش موجود** في القاعدة ⇒ نضيف أثره.
     * - `payment_update` (باتش) ⇒ نضيف الفرق بين القديم والجديد، والصف القديم بنقراه من القاعدة.
     * - `payment_delete` ⇒ نشيل أثر الصف الموجود.
     * وأي حالة مش واضحة (طرف جديد برصيد افتتاحي، صف مش موجود، عنصر مش مفهوم) ⇒ `null` والرجوع
     * للطريقة القديمة. رقم غلط أسوأ من رقم بطيء.
     */
    /**
     * **القاعدة ناقصة سندات ⇒ مفيش رقم منها** (٢٨ ديسمبر ٢٠٢٦): بنقارن عدد السندات في القاعدة بعدد
     * آخر قايمة سندات اتكتبت. لو القاعدة أقل، يبقى فيه صفوف اتمسحت (prune على قايمة جزئية) —
     * والقايمة كانت بتقرا رقم ناقص السندات. في الحالة دي نرجع `null` والطريق القديم، مش رقم غلط.
     */
    let recorded = 0;
    try {
      recorded = Number(localStorage.getItem(`db-payments-count:v1:${userId}`)) || 0;
    } catch {
      recorded = 0;
    }
    if (recorded > 0) {
      const dbCount = (await client.request<number>({ kind: "countPayments" })) ?? 0;
      if (dbCount < recorded) {
        noteDbNull("payments-short", { dbCount, recorded });
        return null;
      }
    }
    /**
     * نفس الفحص للفواتير (٢٨ ديسمبر ٢٠٢٦): قاعدة فيها فواتير أقل من آخر قايمة اتكتبت = صفوف
     * ضايعة، والرصيد منها ناقص. بنرجع للطريق القديم بدل رقم ناقص. (الفواتير مش بتتقص زي السندات،
     * بس الفحص رخيص وبيغطي أي مسار تالت بيمسح.)
     */
    let recordedInvoices = 0;
    try {
      recordedInvoices = Number(localStorage.getItem(`db-invoices-count:v1:${userId}`)) || 0;
    } catch {
      recordedInvoices = 0;
    }
    if (recordedInvoices > 0) {
      const dbInvoices = (await client.request<number>({ kind: "countKept" })) ?? 0;
      if (dbInvoices < recordedInvoices) {
        noteDbNull("invoices-short", { dbInvoices, recordedInvoices });
        return null;
      }
    }
    const overlay = await queueOverlay(client, userId);
    if (overlay === null) {
      noteDbNull("queue-unclear", {});
      return null;
    }
    for (const [key, delta] of overlay) map.set(key, (map.get(key) ?? 0) + delta);
    return map;
  } catch (e) {
    noteDbNull("threw", { error: String((e as Error)?.message ?? e) });
    return null;
  }
}

/**
 * **آخر حركة لكل طرف من القاعدة** (٢٩ ديسمبر ٢٠٢٦): نفس شرط `localDbBalances` بالحرف — القاعدة
 * موجودة، ومربوطة بالمستخدم ده، وأرصدتها موثوقة، والكتابة خلصت. `null` = مفيش قاعدة نثق فيها،
 * والشاشة تحمّل القوائم زي الأول.
 */
export async function localDbPartyLastAt(userId: string): Promise<Map<string, number> | null> {
  if (!userId) return null;
  /**
   * **«لسه بيتحسب» مش «مفيش قاعدة»** (٢٩ ديسمبر ٢٠٢٦، قياس: شاشة الأطراف بارد ٥٠٥ مللي و٦١٠ ميجا
   * قبل وبعد ما الرقم ييجي من القاعدة). الدالة كانت بتاخد `current.client` — والبناء بياخد ~٨٢٤
   * مللي — فبترجع `null` في أول رسمة، والشاشة تفسّرها «مفيش قاعدة» وتحمّل **كل** الفواتير والسندات
   * في الرام. الصحيح: تنتظر البناء (`client()` نفسها promise مشترك) وترجّع `null` بس لو البناء فشل
   * فعلًا. التواريخ مش فلوس، فمش محتاجة شرط `balancesTrusted` — ده بيخص الأرصدة.
   */
  try {
    const started = getLocalDbSession(userId);
    const client = started.current() ?? (await started.client());
    if (!client) return null;
    const rows = (await client.request<Array<{ key: string; at: number }>>({ kind: "partyLastAt" })) ?? [];
    if (rows.length === 0) return null;
    const map = new Map<string, number>();
    for (const row of rows) {
      const at = Number(row.at) || 0;
      if (at > 0) map.set(String(row.key), at);
    }
    return map.size > 0 ? map : null;
  } catch {
    return null;
  }
}

/**
 * أثر الطابور على الأرصدة، محسوب بالفرق بس (مفيش إعادة حساب كاملة).
 * `null` = الحالة مش واضحة ⇒ الشاشة ترجع للطريقة القديمة.
 */
async function queueOverlay(
  client: LocalDbClient,
  userId: string,
): Promise<Map<string, number> | null> {
  try {
    const { readQueue } = await import("./offline-queue");
    const { readWrites } = await import("./write-queue");
    const queued = readQueue(userId) ?? [];
    const writes = readWrites(userId) ?? [];
    if (queued.length === 0 && writes.length === 0) return new Map();

    // طرف جديد برصيد افتتاحي في الطابور: مش بنعرف نحسبه بالفرق ⇒ الطريقة القديمة.
    for (const w of writes) {
      if (w?.op !== "party") continue;
      const opening = Number((w.args as { payload?: { opening_balance?: number } })?.payload?.opening_balance) || 0;
      if (opening !== 0) {
        noteDbNull("queue-party-opening", { id: String((w as { id?: string }).id ?? "") });
        return null;
      }
    }

    const [{ readAll }, { invoiceEffect, voucherEffect }, { canonicalPartyMap, canonicalPartyKey, partySideOf }] =
      await Promise.all([import("./read-all"), import("./accounting"), import("./balance-keys")]);
    const parties = (await readAll("parties").catch(() => [])) as Array<{ id?: string; party_type?: string | null }>;
    const canonical = canonicalPartyMap(parties as never);
    const keyOf = (partyId: string | null | undefined, side: string) => {
      const key = canonicalPartyKey(canonical, partyId ?? null);
      return key ? `${side}:${key}` : null;
    };

    const out = new Map<string, number>();
    const add = (key: string | null, delta: number) => {
      if (!key || !Number.isFinite(delta) || delta === 0) return;
      out.set(key, (out.get(key) ?? 0) + delta);
    };

    // ١) السندات اللي لسه في الطابور ومش في القاعدة.
    const payIds = writes.filter((w) => w?.op === "payment").map((w) => String((w.args as { id?: string })?.id ?? "")).filter(Boolean);
    if (payIds.length > 0) {
      const missing = (await client.request<string[]>({ kind: "missingPayments", ids: payIds })) ?? [];
      const wanted = new Set(missing);
      for (const w of writes) {
        if (w?.op !== "payment") continue;
        const args = w.args as { id?: string; party_id?: string | null; party_type?: string; amount?: number; direction?: string | null };
        if (!wanted.has(String(args.id ?? ""))) continue;
        const side = args.party_type === "supplier" ? "supplier" : "customer";
        add(keyOf(args.party_id ?? null, side), voucherEffect(args.party_type as never, args.direction as never, Number(args.amount) || 0));
      }
    }

    // ٢) الفواتير اللي لسه في الطابور ومش في القاعدة.
    const queuedIds = queued.map((q) => String((q.invoice as { id?: string })?.id ?? q.localId ?? "")).filter(Boolean);
    if (queuedIds.length > 0) {
      const missing = (await client.request<string[]>({ kind: "missingInvoices", ids: queuedIds })) ?? [];
      const wanted = new Set(missing);
      for (const q of queued) {
        const inv = q.invoice as { id?: string; party_id?: string | null; party_type?: string } | undefined;
        const id = String(inv?.id ?? q.localId ?? "");
        if (!wanted.has(id)) continue;
        const effect = invoiceEffect(inv as never);
        if (!effect) continue;
        add(keyOf((inv as { party_id?: string | null }).party_id ?? null, effect.side), effect.amount);
      }
    }

    // ٣) تعديل/حذف سند موجود في القاعدة: الفرق بين الجديد والقديم.
    for (const w of writes) {
      if (w?.op !== "payment_update" && w?.op !== "payment_delete") continue;
      const args = w.args as { id?: string; patch?: { amount?: number; direction?: string | null; party_type?: string } };
      const id = String(args.id ?? "");
      if (!id) return null;
      const stored = (await client.request<Record<string, unknown> | null>({ kind: "paymentRow", id })) ?? null;
      if (!stored) return null; // مش في القاعدة ولا نعرف نحسبه ⇒ الطريقة القديمة
      const partyType = String(stored["party_type"] ?? "");
      const side = partyType === "supplier" ? "supplier" : "customer";
      const key = keyOf((stored["party_id"] as string | null) ?? null, side);
      // **الفرق، مش الجمع** — شوف `balance-overlay.ts`: نفس الحساب في دالة واحدة قابلة للتست.
      const delta =
        w.op === "payment_delete"
          ? paymentDeleteDelta(stored as never)
          : paymentUpdateDelta(stored as never, (args.patch ?? {}) as never);
      add(key, delta);
    }
    return out;
  } catch {
    return null;
  }
}

/** تلات أرقام الرئيسية + العدّاد، من القاعدة بدل ما الفواتير تتحمّل في الرام. */
export interface DbSalesSnapshot {
  today: { sales: number; returns: number; net: number };
  month: { sales: number; returns: number; net: number };
  count: number;
  /**
   * الرقم ده جاي منين (٢٨ ديسمبر ٢٠٢٦): `db` = قاعدة الجهاز، `device` = مستندات الجهاز لأن القاعدة
   * لسه بتتبني. الشاشة بتفضل تقول «البيانات لسه ناقصة» على `device`، مش على `db`.
   */
  source?: "db" | "device";
}

type SalesSplit = { sales: number; returns: number; net: number };

/**
 * **أرقام الرئيسية من القاعدة** (٢٧ ديسمبر ٢٠٢٧): نفس بوابات `localDbBalances` بالحرف — القاعدة
 * جاهزة ومعتمدة، والطابور فاضي. غير كده `null`، والشاشة تكمل من الذاكرة زي الأول (يعني الرقم ما
 * بيختفيش، بس ممكن يتحمّل).
 */
export async function localDbSales(userId: string): Promise<DbSalesSnapshot | null> {
  const current = session;
  if (!current || current.userId !== userId || !current.client || !current.balancesTrusted) return null;
  try {
    const { readQueue } = await import("./offline-queue");
    const { readWrites } = await import("./write-queue");
    if (readQueue(userId).length > 0 || readWrites(userId).length > 0) return null;
  } catch {
    return null;
  }
  const client = current.client;
  await current.writes.catch(() => undefined);
  try {
    const { cairoDay, cairoMonth } = await import("./cairo-time");
    const day = cairoDay(new Date());
    const month = cairoMonth(new Date());
    const [today, monthAgg, count] = await Promise.all([
      client.request<SalesSplit>({ kind: "salesDaySplit", day }),
      client.request<SalesSplit>({ kind: "salesMonthSplit", month }),
      client.request<number>({ kind: "countKept" }),
    ]);
    if (!today || !monthAgg || typeof count !== "number") return null;
    return { today, month: monthAgg, count };
  } catch {
    return null;
  }
}

/**
 * **أحدث الصفحة للرئيسية** — نفس ترتيب `pageInvoices` (وهو نفس ترتيب `compareNewest`)، فالخمسة
 * اللي بتظهر فوق في «أحدث الفواتير» هما نفس الخمسة اللي كانت بتظهر من القايمة الكاملة.
 */
export async function localDbRecentInvoices(userId: string, limit = 50): Promise<Invoice[] | null> {
  const current = session;
  if (!current || current.userId !== userId || !current.client || !current.balancesTrusted) return null;
  try {
    const { readQueue } = await import("./offline-queue");
    const { readWrites } = await import("./write-queue");
    if (readQueue(userId).length > 0 || readWrites(userId).length > 0) return null;
  } catch {
    return null;
  }
  const client = current.client;
  await current.writes.catch(() => undefined);
  try {
    const rows = await client.request<Invoice[]>({ kind: "page", offset: 0, limit });
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}
