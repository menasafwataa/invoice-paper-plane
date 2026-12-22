/**
 * **مسجّل الأخطاء على الجهاز** (٢٠ ديسمبر ٢٠٢٦، مينا: «ببقى بكتب الفاتورة ويطلع منها… أربع مرات
 * وخمس مرات»).
 *
 * البرنامج كان بيقفل من غير أي أثر: مفيش سجل على الجهاز يقول إيه اللي حصل ولا في أي شاشة. اللي
 * بيسأل «ليه بيتقفل» ماكانش قدامه غير التخمين.
 *
 * القاعدة: كل خطأ JS وكل وعد مرفوض بيتسجل على الجهاز (آخر ٢٠)، ومعاه الشاشة والوقت، وذاكرة
 * الـWebView لو المتصفح بيقولها. السجل محلي بحت: ما بيتبعتش لأي مكان، وبيتعرض في الإعدادات
 * ويتشال بزرار.
 */
export interface CrashEntry {
  at: number;
  /** خطأ JS · وعد مرفوض · حدود الخطأ في React. */
  kind: "error" | "rejection" | "boundary";
  message: string;
  stack?: string | undefined;
  /** الشاشة اللي كان عليها (المسار). */
  screen?: string | undefined;
  /** ذاكرة الـWebView لما المتصفح يوفّرها (`performance.memory` في كروم). */
  memory?: { usedMB: number; limitMB: number } | undefined;
}

export const CRASH_LOG_KEY = "crash-log-v1";
export const CRASH_LOG_MAX = 20;
const MESSAGE_LIMIT = 500;
const STACK_LIMIT = 2_000;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function screenNow(): string | undefined {
  try {
    return typeof location !== "undefined" ? location.pathname + location.search : undefined;
  } catch {
    return undefined;
  }
}

/** ذاكرة الـWebView لو المتصفح بيقولها. مش موجودة في كل الأجهزة، وساعتها مفيش رقم. */
export function memoryNow(): { usedMB: number; limitMB: number } | null {
  try {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } }).memory;
    if (!mem?.usedJSHeapSize || !mem?.jsHeapSizeLimit) return null;
    return {
      usedMB: Math.round((mem.usedJSHeapSize / 1024 / 1024) * 10) / 10,
      limitMB: Math.round((mem.jsHeapSizeLimit / 1024 / 1024) * 10) / 10,
    };
  } catch {
    return null;
  }
}

function trim(text: string | undefined, limit: number): string | undefined {
  if (!text) return undefined;
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function readCrashLog(): CrashEntry[] {
  try {
    const raw = store()?.getItem(CRASH_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is CrashEntry => !!e && typeof e === "object" && typeof (e as CrashEntry).message === "string");
  } catch {
    return [];
  }
}

/** بيسجّل خطأ واحد. بيرجع اللي اتسجل، أو null لو التخزين رفض. */
export function logCrash(entry: Omit<CrashEntry, "at"> & { at?: number }): CrashEntry | null {
  const row: CrashEntry = {
    at: entry.at ?? Date.now(),
    kind: entry.kind,
    message: trim(String(entry.message ?? ""), MESSAGE_LIMIT) ?? "",
    ...(trim(entry.stack, STACK_LIMIT) ? { stack: trim(entry.stack, STACK_LIMIT)! } : {}),
    ...(entry.screen ? { screen: trim(entry.screen, 200) } : {}),
    ...(entry.memory ? { memory: entry.memory } : {}),
  };
  try {
    const rows = [...readCrashLog(), row].slice(-CRASH_LOG_MAX);
    store()?.setItem(CRASH_LOG_KEY, JSON.stringify(rows));
    return row;
  } catch {
    return null;
  }
}

export function clearCrashLog(): void {
  try {
    store()?.removeItem(CRASH_LOG_KEY);
  } catch {
    /* مفيش تخزين: مفيش حاجة تتشال */
  }
}

let installed = false;

/** بيسجّل خطأ وعد مرفوض أو خطأ JS. مرة واحدة بس مهما اتنادى. */
export function installCrashLog(): void {
  if (installed) return;
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  installed = true;
  window.addEventListener("error", (event) => {
    const err = (event as ErrorEvent).error as Error | undefined;
    logCrash({
      kind: "error",
      message: err?.message ?? (event as ErrorEvent).message ?? "خطأ",
      stack: err?.stack,
      screen: screenNow(),
      memory: memoryNow() ?? undefined,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = (event as PromiseRejectionEvent).reason as unknown;
    const err = reason instanceof Error ? reason : undefined;
    logCrash({
      kind: "rejection",
      message: err?.message ?? String(reason ?? "وعد مرفوض"),
      stack: err?.stack,
      screen: screenNow(),
      memory: memoryNow() ?? undefined,
    });
  });
}

/**
 * **قياس الذاكرة كل دقيقة** (٢٢ ديسمبر ٢٠٢٦): مينا بيقول «بيطلع من البرنامج ويقفل» ومفيش أي خطأ
 * JS في السجل — يعني النظام قاتله (ذاكرة)، مش كود كسر. السطر ده بيسجّل الذاكرة المستخدمة والحد
 * الأعلى اللي وصلت له كل دقيقة، فلو الجهاز قتل البرنامج نعرف كان واقف على كام.
 *
 * النوع `memory` مش خطأ: بيتسجل في نفس السجل بس مش بيتعدّ في «الأخطاء».
 */
export interface MemorySample {
  at: number;
  usedMB: number;
  limitMB: number;
  /** أعلى رقم وصلت له الجلسة دي. */
  peakMB: number;
  screen?: string | undefined;
}

export const MEMORY_LOG_KEY = "crash-memory-v1";
export const MEMORY_LOG_MAX = 40;

let peakMB = 0;
let memoryTimer: ReturnType<typeof setInterval> | undefined;

export function startMemoryWatch(intervalMs = 60_000): void {
  if (memoryTimer || typeof window === "undefined") return;
  const tick = () => {
    const now = memoryNow();
    if (!now) return;
    peakMB = Math.max(peakMB, now.usedMB);
    try {
      const raw = store()?.getItem(MEMORY_LOG_KEY);
      const list = raw ? (JSON.parse(raw) as MemorySample[]) : [];
      const next = [{ at: Date.now(), usedMB: now.usedMB, limitMB: now.limitMB, peakMB, screen: screenNow() }, ...(Array.isArray(list) ? list : [])].slice(0, MEMORY_LOG_MAX);
      store()?.setItem(MEMORY_LOG_KEY, JSON.stringify(next));
    } catch {
      /* التخزين رفض: القياس ما يوقفش البرنامج */
    }
  };
  tick();
  memoryTimer = setInterval(tick, intervalMs);
}

export function readMemoryLog(): MemorySample[] {
  try {
    const raw = store()?.getItem(MEMORY_LOG_KEY);
    const list = raw ? (JSON.parse(raw) as MemorySample[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** للاختبارات: بيسمح بالتثبيت تاني بعد تصفير السجل. */
export function resetCrashLogForTests(): void {
  installed = false;
}
