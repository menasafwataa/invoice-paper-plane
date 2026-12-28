/**
 * **عدّاد التجميد** (٢٤ ديسمبر ٢٠٢٦): أرقام في سجل التشغيل، مش على الشاشة.
 *
 * مينا بيقول «البرنامج بيقفل وهو بيكتب». القياس المحلي بيقول إن كل حساب لوحده في المللي ثانية،
 * فالمشكلة إما **عدد مرات** الحساب/القراءة، أو **الذاكرة**. العدّاد ده بيطبع كل ٣٠ ثانية:
 * عدد قراءات الميرور · عدد النسخ الحية · حجم الذاكرة · أطول استجابة · عدد أحداث الشاشة.
 * أول ما يتجمّد، الرقم اللي قبله في السجل هو الدليل بدل التخمين.
 */
const WINDOW_MS = 30_000;

interface ProbeState {
  reads: number;
  events: number;
  worstMs: number;
  worstWhat: string;
  copies: number;
  since: number;
  /**
   * **المهام الطويلة** (٢٨ ديسمبر ٢٠٢٦): السطر اللي جه من جهاز مينا كان «[تجميد] 33s · قراءات
   * الميرور 3 · أطول 0ms» — النافذة ٣٣ ثانية بدل ٣٠، وأطول حدث صفر. يعني المؤقّت نفسه اتأخر ٣ ثواني
   * والخيط الرئيسي كان مشغول بحاجة **مش من قراءات الميرور ولا من أحداث الشاشة**. العدّاد ده بيقيس
   * المهمة نفسها: كام واحدة، أطولها كام، وعلى إيه (نص السمة اللي المتصفح بيديها).
   */
  longTasks: number;
  worstLongMs: number;
  worstLongWhat: string;
}

const state: ProbeState = {
  reads: 0,
  events: 0,
  worstMs: 0,
  worstWhat: "",
  copies: 0,
  since: Date.now(),
  longTasks: 0,
  worstLongMs: 0,
  worstLongWhat: "",
};
const seen = new WeakSet<object>();

function heapMb(): number | null {
  try {
    const perf = performance as unknown as { memory?: { usedJSHeapSize?: number } };
    const used = perf.memory?.usedJSHeapSize;
    return typeof used === "number" ? Math.round((used / 1048576) * 10) / 10 : null;
  } catch {
    return null;
  }
}

/**
 * **السطر ما يتكتبش غير لما فيه حاجة تستاهل** (٢٨ ديسمبر ٢٠٢٦، المراجع: «أي جلسة ساكنة ٣٠ ثانية
 * بتتكتب كتجميد، وده اللي خلانا نطارد رقم مش موجود»). كان بيطبع كل ٣٠ ثانية حتى لو مفيش حدث ولا مهمة
 * طويلة، فسطر «[تجميد] 33s · أحداث 0 · أطول 0ms» كان بيقرا كأن البرنامج جمّد ٣٣ ثانية وهو ساكن.
 *
 * الشرط دلوقتي: مهمة طويلة ≥ ٣٠٠ مللي، أو حدث شاشة ≥ ٣٠٠ مللي، أو النافذة اتأخرت عن الـ٣٠ ثانية
 * بأكتر من ١.٥ ثانية (يعني المؤقّت نفسه اتأخر)، أو ٢٠ قراءة ميرور في نافذة واحدة (عاصفة قراءة).
 * غير كده الأرقام بتتصفّر في السكوت.
 */
const LONG_TASK_MS = 300;
const EVENT_MS = 300;
const STRETCH_MS = 1_500;
const READ_STORM = 20;

function worthReporting(now: number, seconds: number): boolean {
  const stretched = now - state.since - WINDOW_MS > STRETCH_MS;
  return (
    state.worstLongMs >= LONG_TASK_MS ||
    state.worstMs >= EVENT_MS ||
    stretched ||
    state.reads >= READ_STORM
  );
}

function flush() {
  const now = Date.now();
  const seconds = Math.max(1, Math.round((now - state.since) / 1000));
  if (!worthReporting(now, seconds)) {
    // جلسة ساكنة: مفيش حاجة تتقال، والأرقام بتتصفّر.
    state.reads = 0;
    state.events = 0;
    state.worstMs = 0;
    state.worstWhat = "";
    state.longTasks = 0;
    state.worstLongMs = 0;
    state.worstLongWhat = "";
    state.since = now;
    return;
  }
  const heap = heapMb();
  const line =
    `[تجميد] ${seconds}s · قراءات الميرور ${state.reads} (${Math.round((state.reads / seconds) * 60)}/دقيقة) · نسخ حية ${state.copies} · ` +
    `أحداث ${state.events} · أطول ${Math.round(state.worstMs)}ms${state.worstWhat ? ` (${state.worstWhat})` : ""}` +
    ` · مهام طويلة ${state.longTasks}` +
    (state.worstLongMs > 0 ? ` · أطولها ${Math.round(state.worstLongMs)}ms${state.worstLongWhat ? ` (${state.worstLongWhat})` : ""}` : "") +
    (heap === null ? " · الذاكرة غير متاحة" : ` · ذاكرة ${heap} ميجا`);
  /**
   * **السطر بيدخل سجل التشغيل كمان** (٢٤ ديسمبر ٢٠٢٦): الكونسول مش بيتقري على تليفون مينا. السجل
   * اللي بيفضل بعد إعادة التشغيل (`launch-log-v1`) هو اللي بنشوفه لما البرنامج يقفل — فالسطر بيتكتب
   * هناك كمان، وبيفضل بعد القفلة.
   */
  try {
    const key = "launch-log-v1";
    const raw = localStorage.getItem(key);
    const rows = raw ? (JSON.parse(raw) as unknown[]) : [];
    rows.push({ at: Date.now(), kind: "freeze", screen: "", note: line });
    while (rows.length > 20) rows.shift();
    localStorage.setItem(key, JSON.stringify(rows));
  } catch {
    /* جهاز ما بيكتبش: الكونسول يكفي */
  }
  // eslint-disable-next-line no-console
  console.log(
    `[تجميد] ${seconds}s · قراءات الميرور ${state.reads} (${Math.round((state.reads / seconds) * 60)}/دقيقة) · نسخ حية ${state.copies} · ` +
      `أحداث ${state.events} · أطول ${Math.round(state.worstMs)}ms${state.worstWhat ? ` (${state.worstWhat})` : ""}` +
      ` · مهام طويلة ${state.longTasks}` +
      (state.worstLongMs > 0 ? ` · أطولها ${Math.round(state.worstLongMs)}ms${state.worstLongWhat ? ` (${state.worstLongWhat})` : ""}` : "") +
      (heap === null ? " · الذاكرة غير متاحة" : ` · ذاكرة ${heap} ميجا`),
  );
  state.reads = 0;
  state.events = 0;
  state.worstMs = 0;
  state.worstWhat = "";
  state.longTasks = 0;
  state.worstLongMs = 0;
  state.worstLongWhat = "";
  state.since = now;
}

let timer: ReturnType<typeof setInterval> | null = null;

/**
 * **مراقب المهام الطويلة** (٢٨ ديسمبر ٢٠٢٦): `PerformanceObserver` بيقول كل مهمة عدّت ٥٠ مللي،
 * ومعاها `attribution` من المتصفح (اسم/نوع الحاوية اللي شغّلت الشغل). من غير الكلام ده، سطر
 * «تجميد ٣٣ ثانية» مش بيقول إيه اللي جمّد. لو المتصفح مش داعم، السطر بيفضل زي ما هو.
 */
function watchLongTasks(): void {
  if (typeof PerformanceObserver === "undefined" || typeof window === "undefined") return;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.longTasks += 1;
        if (entry.duration > state.worstLongMs) {
          state.worstLongMs = entry.duration;
          const attr = (entry as unknown as { attribution?: Array<{ name?: string; containerType?: string }> }).attribution?.[0];
          state.worstLongWhat = [attr?.containerType, attr?.name].filter(Boolean).join(":") || entry.name || "longtask";
        }
      }
    });
    observer.observe({ entryTypes: ["longtask"] });
  } catch {
    /* متصفح قديم: بنكمل بقراءات الميرور وأحداث الشاشة */
  }
}

function ensureTimer() {
  if (timer !== null || typeof window === "undefined") return;
  watchLongTasks();
  timer = setInterval(flush, WINDOW_MS);
  (timer as unknown as { unref?: () => void }).unref?.();
}

/** قراءة واحدة من ميرور الجهاز. `key` اسم القايمة، و`rows` الصفوف الراجعة. */
export function noteMirrorRead(key: string, rows: unknown) {
  state.reads += 1;
  if (rows && typeof rows === "object" && !seen.has(rows as object)) {
    seen.add(rows as object);
    state.copies += 1;
  }
  void key;
  ensureTimer();
}

/** حدث على شاشة الفاتورة (حرف مكتوب، حفظ، فتح) مع زمنه بالمللي ثانية. */
export function noteScreenEvent(what: string, ms: number) {
  state.events += 1;
  if (ms > state.worstMs) {
    state.worstMs = ms;
    state.worstWhat = what;
  }
  ensureTimer();
}

/** يطبع فورًا — يُنادى عند فتح الشاشة أو عند أي شيء غريب. */
export function flushFreezeProbe() {
  flush();
}
