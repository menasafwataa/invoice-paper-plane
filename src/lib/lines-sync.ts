import { supabase } from "@/integrations/supabase/client";
import { readLinesMirror, readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { isLocalOnly } from "./local-only";
import { currentUserId } from "./session";

/**
 * Every invoice line, downloaded in small pages that are saved as they arrive.
 *
 * The first version asked for the whole list in one query. On a phone link that is one request per
 * thousand rows with nothing written until the last one lands: a page that failed started the whole
 * list again, and the screen showed a spinner with no number for hours. This keeps what it has,
 * says how far it got, and carries on from the last saved row next time.
 */

/** Rows per request. Small enough that a page is seconds even on a weak link. */
const PAGE = 300;
/** One page may not hang: it fails and is retried. */
const PAGE_TIMEOUT_MS = 20_000;
const PAGE_RETRIES = 3;
/**
 * **الكتابة بتقلّ كل ما الليد يكبر** (٢٢ ديسمبر ٢٠٢٦). كان كل ٤ صفحات بيكتب المصفوفة المتراكمة
 * كلها: على ١٠٧٣٤ فاتورة ده O(n²) على الـmain thread — آلاف الميجابايت مكتوبة، GC شغال على طول،
 * وأندرويد بيقتل البرنامج. بقى: ٤ صفحات في الأول، وبعدين كل ما الليد يكبر الفاصل بيتضاعف لحد ٣٢
 * صفحة. اللي بيضيع لو الجهاز قُتل = أقصى ٣٢ صفحة، والاستكمال بيكمّل من آخر صفحة محفوظة.
 */
const SAVE_EVERY_PAGES_FIRST = 4;
const SAVE_EVERY_PAGES_MAX = 32;

/** صفحة الحفظ الجاية: ٤، ١٢، ٢٨، ٦٠… (الفاصل بيتضاعف لحد ٣٢). */
const nextSaveAt = (pages: number, step: number): { at: number; step: number } => {
  const next = step >= SAVE_EVERY_PAGES_MAX ? SAVE_EVERY_PAGES_MAX : step * 2;
  return { at: pages + next, step: next };
};

export interface LinesProgress {
  /** Lines in hand. */
  rows: number;
  /** Invoices that have at least one line in hand. */
  invoices: number;
  /** How many lines the server says it has (0 when it did not say). */
  total: number;
  done: boolean;
  /** الصفحة وقعت وبنستنى قبل ما نطلبها تاني — الشاشة بتقول كده بدل ما تبان واقفة. */
  retrying?: boolean;
}

type LineRow = { id: string; invoice_id?: string | null };

const rowsOf = async (): Promise<LineRow[]> => {
  const saved = await readOfflineEntry<LineRow[]>("invoice_items").catch(() => undefined);
  return Array.isArray(saved) ? saved : [];
};

const countInvoices = (rows: LineRow[]): number => {
  const ids = new Set<string>();
  for (const r of rows) if (r.invoice_id) ids.add(String(r.invoice_id));
  return ids.size;
};

/**
 * The one counter for «بنود كام فاتورة على الجهاز».
 *
 * The screen counted this twice: once from the device (`linesOnDevice`, which knows about the
 * reports mirror) and once from the download's own progress (`countInvoices`, which only knows the
 * downloader's copy). A phone that already held the year read «من الموبايل ٣٤٠ فاتورة» above a
 * progress line saying «بنود ٠ فاتورة» — two numbers for the same thing, so neither was trusted.
 * Both call sites go through here now, so there is one rule: the downloader's copy if it has rows,
 * otherwise the mirror.
 */
const heldCount = (rows: LineRow[], carried: LineRow[]): { rows: number; invoices: number } => {
  const use = rows.length ? rows : carried;
  return { rows: use.length, invoices: countInvoices(use) };
};

/** The reports mirror's lines, shaped like `invoice_items` rows so one counter reads both. */
const mirrorLineRows = async (): Promise<LineRow[]> => {
  const mirror = await readLinesMirror().catch(() => undefined);
  const out: LineRow[] = [];
  for (const inv of mirror?.rows ?? []) {
    const id = String(inv.id);
    for (const _ of inv.invoice_items ?? []) out.push({ id, invoice_id: id });
  }
  return out;
};

const save = async (rows: LineRow[], allowShrink = false): Promise<{ written: number; kept: number }> => {
  const uid = await currentUserId();
  if (!uid) return { written: 0, kept: 0 };
  /**
   * **حذف حقيقي من السيرفر** (٢٦ ديسمبر ٢٠٢٦): لما التنزيل **يكمل** وعدّاد السيرفر يقول إن فيه صفوف
   * اتشالت، الحذف بيتكتب. الحارس بيمنع النقص في كل حالة تانية (فشل، قطع، إيقاف).
   */
  if (allowShrink) {
    const onDevice = await rowsOf();
    await writeOfflineEntry(uid, "invoice_items", { data: rows, savedAt: Date.now() } as never, { allowShrink: true });
    return { written: rows.length, kept: onDevice.length };
  }
  /**
   * **`invoice_items` ما ينقصش أبدًا** (٢٦ ديسمبر ٢٠٢٦، مينا: «٧٠٬٤٨٧ سجل» ثم «١٧٬٠٥٦ سجل» في
   * ٢٥ دقيقة). `save(rows)` كانت بتكتب المصفوفة اللي في إيد التنزيل **فوق الجدول كله**؛ فلو التنزيل
   * بدأ من مصفوفة ناقصة أو السيرفر وقع، اللي على الجهاز بيتشال. دلوقتي بنقرا اللي على الجهاز
   * وبنكتب **اتحاد الصفين بالمعرّف** — صف قديم ما بيتشالش، والجديد بيزيد.
   */
  const onDevice = await rowsOf();
  const merged = mergeById(onDevice, rows);
  if (merged.length < onDevice.length) return { written: 0, kept: onDevice.length };
  await writeOfflineEntry(uid, "invoice_items", { data: merged, savedAt: Date.now() } as never);
  return { written: merged.length, kept: onDevice.length };
};

/** صفوف مدمجة بالمعرّف: صف قديم ما بيتشالش، والجديد بياخد مكانه. */
const mergeById = (base: LineRow[], next: LineRow[]): LineRow[] => {
  const out: LineRow[] = [];
  const at = new Map<string, number>();
  /**
   * **صف بلا معرّف ما يتكررش** (٢٦ ديسمبر ٢٠٢٦): ملف البنود اللي بيتبعت لمينا فيه ٤٤١ صف بلا `id`
   * (بنود جاية من مستند الفاتورة نفسه). `next` بيبدأ من نفس صفوف `onDevice`، فكل صف بلا معرّف كان
   * هيتضاف مرتين — والعدد يتضاعف مع كل حفظ. بنقارن **الكائن نفسه**، مش محتواه: نفس الصف ما يتكررش،
   * وصفين مختلفين بنفس المحتوى بيفضلوا (مافيش صف بيتشال).
   */
  const seenRefs = new Set<LineRow>();
  const push = (r: LineRow) => {
    const id = r?.id == null ? "" : String(r.id);
    if (!id) {
      if (seenRefs.has(r)) return;
      seenRefs.add(r);
      out.push(r);
      return;
    }
    const i = at.get(id);
    if (i === undefined) {
      at.set(id, out.length);
      out.push(r);
    } else out[i] = r;
  };
  for (const r of base) push(r);
  for (const r of next) push(r);
  return out;
};

/** الفاصل بين محاولتين لنفس الصفحة، وبيكبر لحد السقف. */
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** بينام، بس الزرار بيتسمع منه كل ثانية: الإيقاف لازم يردّ فورًا مش بعد الفاصل كله. */
async function waitOrStop(ms: number, shouldStop?: () => boolean): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (shouldStop?.()) return true;
    await sleep(Math.min(1_000, until - Date.now()));
  }
  return shouldStop?.() === true;
}

/** One page, with a deadline and a retry. `null` means the user stopped while it was failing. */
async function fetchPage(afterId: string | null, shouldStop?: () => boolean): Promise<LineRow[] | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= PAGE_RETRIES; attempt++) {
    // الإيقاف بيتسمع منه بين المحاولات كمان، مش بعد ما التلاتة تخلص.
    if (shouldStop?.()) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
    try {
      let query = supabase
        .from("invoice_items" as never)
        /**
         * **`unit_cost` مش `cost`** (١٩ ديسمبر ٢٠٢٦): العمود `cost` مش موجود في `invoice_items`
         * أصلًا، فالسيرفر كان بيرد `400 · 42703 · column invoice_items.cost does not exist`،
         * والصفحة بتعيد ٣ مرات وتفشل ⇒ الخطوة «أصناف فواتير آخر سنة» مستحيل تنجح ⇒ الفاتورة
         * المحفوظة بتتفتح أوفلاين من غير بنود والتقارير أوفلاين ناقصة.
         *
         * ونفس أعمدة `ITEM_DOWNLOAD_COLS` في `data.ts` بالحرف: من غير `unit_factor` كل كمية
         * بترجع ١ (الكرتونة ١٢ تتحسب ١)، ومن غير `unit`/`promo_discount` السطر أوفلاين مش زي
         * السطر أونلاين. مصدرين مختلفين لنفس الجدول = رقمين مختلفين على نفس الشاشة.
         */
        .select("id,invoice_id,product_id,product_name,qty,price,total,discount,unit,unit_cost,promo_discount,promo_kind,promo_name,unit_factor")
        .order("id", { ascending: true })
        .limit(PAGE);
      if (afterId) query = query.gt("id", afterId);
      const { data, error } = await (query as unknown as { abortSignal: (s: AbortSignal) => Promise<{ data: unknown; error: { message: string } | null }> }).abortSignal(
        controller.signal,
      );
      if (error) throw new Error(error.message);
      return (data ?? []) as LineRow[];
    } catch (e) {
      lastError = e;
      if (await waitOrStop(800 * (attempt + 1), shouldStop)) return null;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("page failed");
}

/**
 * **الصفحة اللي تفشل بتتطلب تاني على نفس المكان، لحد ما تنزل أو المستخدم يوقف** (٢٢ ديسمبر ٢٠٢٦).
 *
 * كان: ٣ محاولات وبعدها `throw` — والتنزيل يقف عند صفحة، واللي نزل محفوظ بس الناقص يفضل ناقص
 * لحد ما حد يدوس تاني. على شبكة موبايل صفحة واحدة بتفشل عادي، والمفروض ما تكلّفش التنزيل كله.
 * مفيش أي مسح هنا: الصفوف اللي في الليد بتفضل زي ما هي، والـcursor ما بيتحركش إلا بعد صفحة نزلت.
 */
/**
 * **التنزيل بيسيب الشاشة للمستخدم** (٢٢ ديسمبر ٢٠٢٦، مينا: «تجميد على كل الشاشات»). الكتابة والقراءة
 * على نفس المخزن، فالتنزيل الشغال في الخلفية بيقعد في سكة الشاشة. بقى: أي لمسة/تمرير/كتابة بتوقف
 * التنزيل، وبيكمّل لما الجهاز يسكن ٣ ثواني — واللي نزل محفوظ زي ما هو.
 */
const QUIET_MS = 3_000;
let lastTouchAt = 0;
let watchedWindow: unknown = null;
const markTouch = () => {
  lastTouchAt = Date.now();
};
function watchTouches(): void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  if (watchedWindow === window) return;
  watchedWindow = window;
  for (const event of ["pointerdown", "keydown", "wheel", "touchstart", "scroll"]) {
    window.addEventListener(event, markTouch, { passive: true });
  }
}

/** يستنى لحد ما الجهاز يسكن، وبردو بيسمع منه زرار الإيقاف. `true` = المستخدم وقف. */
async function waitForQuiet(shouldStop?: () => boolean): Promise<boolean> {
  while (Date.now() - lastTouchAt < QUIET_MS) {
    if (shouldStop?.()) return true;
    await sleep(500);
  }
  return shouldStop?.() === true;
}

async function fetchPageUntilItLands(
  afterId: string | null,
  shouldStop?: () => boolean,
  onWaiting?: (waiting: boolean) => void,
): Promise<{ page: LineRow[]; stopped: boolean }> {
  let wait = RETRY_BASE_MS;
  for (;;) {
    if (shouldStop?.()) return { page: [], stopped: true };
    try {
      const page = await fetchPage(afterId, shouldStop);
      if (page === null) return { page: [], stopped: true };
      return { page, stopped: false };
    } catch {
      onWaiting?.(true);
      if (await waitOrStop(wait, shouldStop)) return { page: [], stopped: true };
      wait = Math.min(wait * 2, RETRY_MAX_MS);
    }
  }
}

async function serverCount(): Promise<number> {
  const { count, error } = await supabase
    .from("invoice_items" as never)
    .select("id", { count: "exact", head: true });
  if (error) return 0;
  return count ?? 0;
}

/**
 * Carries on from what the device already holds. `fromScratch` throws that away and starts again,
 * which is only for a device whose copy is known to be wrong.
 */
export async function syncInvoiceLines(opts: {
  onProgress?: (p: LinesProgress) => void;
  shouldStop?: () => boolean;
  fromScratch?: boolean;
} = {}): Promise<{ rows: number; invoices: number; stopped: boolean }> {
  /**
   * **الوضع المحلي: مفيش سيرفر نطابق معاه** (٢٦ ديسمبر ٢٠٢٦). البنود في الوضع ده بتيجي من المستندات
   * على الجهاز، والباب اللي بيقارن صفوف الجهاز بعدد السيرفر مالوش معنى هنا — بيتقفل خالص.
   */
  if (isLocalOnly()) {
    const held = await linesOnDevice();
    opts.onProgress?.({ ...held, total: 0, done: true });
    return { ...held, stopped: true };
  }
  watchTouches();
  const rows = opts.fromScratch ? [] : await rowsOf();
  // The mirror counts too, so the progress line and the badge above it never disagree.
  const carried = opts.fromScratch ? [] : await mirrorLineRows();
  let cursor = rows.length ? String(rows[rows.length - 1]?.id ?? "") || null : null;
  const total = await serverCount();
  let pages = 0;
  let stopped = false;
  let saveAt = SAVE_EVERY_PAGES_FIRST;
  let saveStep = SAVE_EVERY_PAGES_FIRST;
  const report = (retrying = false) =>
    opts.onProgress?.({
      ...heldCount(rows, carried),
      total,
      done: false,
      ...(retrying ? { retrying: true } : {}),
    });
  report();
  for (;;) {
    if (opts.shouldStop?.()) {
      stopped = true;
      break;
    }
    if (await waitForQuiet(opts.shouldStop)) {
      stopped = true;
      break;
    }
    const got = await fetchPageUntilItLands(cursor, opts.shouldStop, (waiting) => report(waiting));
    if (got.stopped) {
      stopped = true;
      break;
    }
    const page = got.page;
    if (page.length === 0) break;
    rows.push(...page);
    cursor = String(page[page.length - 1]?.id ?? cursor ?? "");
    pages += 1;
    if (pages >= saveAt) {
      await save(rows);
      const next = nextSaveAt(pages, saveStep);
      saveAt = next.at;
      saveStep = next.step;
    }
    report();
    if (page.length < PAGE) break;
  }
  /**
   * **الصفوف اللي اتشالت من السيرفر بتتشال من الجهاز** (٢٢ ديسمبر ٢٠٢٦، مراجعة المدفوعات #٢١):
   * التنزيل كان بيضيف بس — فاتورة/بند اتمسح على السيرفر كان يفضل على الجهاز للأبد، والتقارير
   * أوفلاين تحسبه. العدّاد اللي السيرفر بيرجّعه هو الفرق الوحيد اللي نقدر نشوفه من غير تنزيل كامل:
   * لو الجهاز شايل صفوف أكتر من اللي السيرفر بيقوله، النسخة المحلية غلط ⇒ إعادة تنزيل من الأول مرة
   * واحدة (بعد ما كان ناقص، مش كل مرة).
   */
  let authoritative = false;
  if (!stopped && total > 0 && rows.length > total && !opts.fromScratch) {
    /**
     * **التنزيل الجديد في مصفوفة جديدة، والقديمة ما تتمسحش** (٢٦ ديسمبر ٢٠٢٦): كان هنا
     * `rows.length = 0` — بيمسح ٥٤ ألف بند من الرام **قبل** ما البديل في إيده. ولو السيرفر وقع بعديها،
     * `save(rows)` بيكتب اللي جمعه بس فوق الجدول كله على الجهاز. دلوقتي القديم بيفضل زي ما هو،
     * والجديد بيتجمع لوحده، وما بياخدش مكانه غير لو طلع **أكبر أو مساوي**.
     */
    const fresh: LineRow[] = [];
    let freshCursor: string | null = null;
    for (;;) {
      if (opts.shouldStop?.()) {
        stopped = true;
        break;
      }
      const got = await fetchPageUntilItLands(freshCursor, opts.shouldStop, (waiting) => report(waiting));
      if (got.stopped) {
        stopped = true;
        break;
      }
      const page = got.page;
      if (page.length === 0) break;
      fresh.push(...page);
      freshCursor = String(page[page.length - 1]?.id ?? freshCursor ?? "");
      report();
      if (page.length < PAGE) break;
    }
    /**
     * **متى ينزل العدد؟** (٢٦ ديسمبر ٢٠٢٦): لو التمريرة كملت (مش متوقفة) والجديد مش أقل — ناخده.
     * ولو الجديد أقل، ينفع ناخده **بس** لما التمريرة كملت والعدّاد اللي السيرفر رجّعه يقول إن ده
     * العدد الحقيقي (`fresh.length >= total`) — ساعتها ده حذف حقيقي، مش نقص.
     */
    const adopt =
      !stopped && (fresh.length >= rows.length || (total > 0 && fresh.length >= total));
    if (adopt) {
      authoritative = fresh.length < rows.length;
      rows.length = 0;
      rows.push(...fresh);
    }
  }
  await save(rows, authoritative);
  const held = heldCount(rows, carried);
  const result = { rows: held.rows, invoices: held.invoices, stopped };
  opts.onProgress?.({ ...result, total, done: true });
  return result;
}

/**
 * What the device holds right now, without touching the network.
 *
 * Two copies of the lines can live on the phone: the one this downloader writes, and the year of
 * them the reports read offline (the `lines` mirror). The backup takes its lines from either, so
 * the count has to look at both - a phone that had the year already was told it held none, and the
 * backup screen called the copy short.
 */
export async function linesOnDevice(): Promise<{ rows: number; invoices: number }> {
  const rows = await rowsOf();
  // The mirror is only read when the downloader's own copy is empty - same rule as `heldCount`.
  return heldCount(rows, rows.length ? [] : await mirrorLineRows());
}
