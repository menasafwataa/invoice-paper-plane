import { peakMemoryMB } from "./memory-trim";
import { localDbBytes } from "./local-db";
/**
 * **سجل إعادة التشغيل** (٢٠ ديسمبر ٢٠٢٦، مينا: «البرنامج بيطلع من الفاتورة لوحده»).
 *
 * سجل الأخطاء طلع فاضي — يعني الخروج مش استثناء في الكود. أندرويد بيقتل الـWebView أو بيعيد إنشاء
 * الـActivity، والبرنامج بيرجع يفتح من غير أي أثر. السجل ده بيسجّل كل مرة البرنامج بيتخبّى أو يبدأ:
 * وقت · الشاشة · مسودة مفتوحة ولا لأ. لما يرجع، السطر اللي قبله بيقول كان فين.
 *
 * و«keyboard»: الكيبورد اتفتح (٢٠ ديسمبر ٢٠٢٦، مينا: كل الصور اللي فيها القفلة كان فيها كيبورد عربي
 * مفتوح على شاشة الإدخال). لو حصل «start» بعد «keyboard» على طول، يبقى فتح الكيبورد هو اللي بيعيد
 * تحميل الصفحة.
 *
 * كل سطر فيه كمان **قمة الذاكرة** في الجلسة (لو المتصفح بيقولها) — عشان نشوف الرقم قبل القفلة.
 *
 * محلي بحت، وبس آخر ٢٠ سطر.
 */
export interface LaunchEntry {
  at: number;
  kind: "start" | "hidden" | "visible" | "keyboard";
  screen: string;
  /** مسودة فاتورة موجودة على الجهاز في اللحظة دي. */
  draft: boolean;
  /** قمة ذاكرة البرنامج في الجلسة دي (ميجا) — الرقم اللي قبل القفلة. */
  peakMB?: number;
  /** حجم ملف قاعدة الجهاز لما تكون موجودة (ميجا). */
  dbMB?: number;
  /** أعداد المستندات على الجهاز ومجاميع الأرصدة كما يحسبها الجهاز. */
  counts?: string;
}

export const LAUNCH_LOG_KEY = "launch-log-v1";
export const LAUNCH_LOG_MAX = 20;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** فيه مسودة فاتورة مكتوبة على الجهاز؟ (تعديل فاتورة أو فاتورة جديدة) */
export function draftOpenNow(): boolean {
  try {
    const ls = store();
    if (!ls) return false;
    for (let i = 0; i < ls.length; i += 1) {
      const key = ls.key(i);
      if (key && (key.startsWith("invoice-draft-v1:") || key.startsWith("new-invoice-draft-v1:"))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function screenNow(): string {
  try {
    return typeof location !== "undefined" ? location.pathname + location.search : "";
  } catch {
    return "";
  }
}

export function readLaunchLog(): LaunchEntry[] {
  try {
    const raw = store()?.getItem(LAUNCH_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is LaunchEntry => !!e && typeof e === "object" && typeof (e as LaunchEntry).screen === "string");
  } catch {
    return [];
  }
}

export function logLaunch(kind: LaunchEntry["kind"], screen: string = screenNow()): LaunchEntry | null {
  const peak = peakMemoryMB();
  const dbBytes = localDbBytes();
  const row: LaunchEntry = {
    at: Date.now(),
    kind,
    screen: screen.slice(0, 200),
    draft: draftOpenNow(),
    ...(peak > 0 ? { peakMB: peak } : {}),
    ...(dbBytes > 0 ? { dbMB: Math.round((dbBytes / 1024 / 1024) * 10) / 10 } : {}),
  };
  try {
    const rows = [...readLaunchLog(), row].slice(-LAUNCH_LOG_MAX);
    store()?.setItem(LAUNCH_LOG_KEY, JSON.stringify(rows));
    return row;
  } catch {
    return null;
  }
}

export async function noteLaunchCounts(): Promise<void> {
  try {
    const { deviceCounts, deviceCountsLine } = await import("./device-counts");
    const line = deviceCountsLine(await deviceCounts());
    const rows = readLaunchLog();
    const at = rows.map((row) => row.kind).lastIndexOf("start");
    if (at < 0) return;
    rows[at] = { ...rows[at]!, counts: line };
    store()?.setItem(LAUNCH_LOG_KEY, JSON.stringify(rows));
  } catch {
    /* القياس مساعد، مش شرط لفتح البرنامج */
  }
}

export function clearLaunchLog(): void {
  try {
    store()?.removeItem(LAUNCH_LOG_KEY);
  } catch {
    /* مفيش تخزين */
  }
}

let installed = false;

/** بيسجّل بداية التشغيل والخبْو والرجوع. مرة واحدة. */
export function installLaunchLog(): void {
  if (installed) return;
  if (typeof window === "undefined" || typeof document === "undefined") return;
  installed = true;
  logLaunch("start");
  document.addEventListener("visibilitychange", () => {
    logLaunch(document.visibilityState === "hidden" ? "hidden" : "visible");
  });
  /**
   * **الكيبورد** (٢٠ ديسمبر ٢٠٢٦): فتح الكيبورد بيصغّر `visualViewport`. بنسجل أول مرة في كل فتحة
   * كيبورد (مش مع كل خانة)، عشان نعرف لو اللي بعدها إعادة تحميل.
   */
  const vv = (window as unknown as { visualViewport?: VisualViewport }).visualViewport;
  if (vv) {
    let open = false;
    const base = vv.height;
    vv.addEventListener("resize", () => {
      const shrunk = vv.height < base - 120;
      if (shrunk && !open) {
        open = true;
        logLaunch("keyboard");
      } else if (!shrunk && open) {
        open = false;
      }
    });
  }
  // الرجوع من الخلفية في أندرويد بيمر من هنا كمان على بعض الأجهزة.
  window.addEventListener("pageshow", () => logLaunch("visible"));
}

export function resetLaunchLogForTests(): void {
  installed = false;
}
