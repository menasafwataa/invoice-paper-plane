/**
 * عدّاد التنقل بين الشاشات: من لحظة الضغط لحد أول رسم للشاشة الجديدة.
 *
 * ليه: مينا شكا إن «من شاشة لشاشة، تقيل»، وكل قياس عندنا على Chrome مش على موبايله — وموبايله أبطأ.
 * فالرقم اللي يهم هو رقمه هو، على جهازه، في شغله الحقيقي. العدّاد ده بيسجله.
 *
 * التكلفة: نداءين `performance.now()` لكل تنقل + كتابة واحدة مؤجّلة (debounce) لكل مجموعة تنقلات.
 * مفيش أي عمل على مسار الرسم نفسه، ومفيش أي طلب شبكة. لو التخزين مقفول، العدّاد بيسكت وما بيكسرش.
 */
export interface NavEntry {
  /** وقت التنقل (ms من بداية اليوم على الجهاز). */
  at: number;
  from: string;
  to: string;
  /** الزمن من الضغط لحد أول رسم للشاشة الجديدة. */
  ms: number;
}

/** آخر كام تنقل بنحفظهم. */
export const NAV_CAP = 50;

const KEY = "nav-timing:v1";

/**
 * اسم الشاشة من المسار: المعرّفات بتتحوّل لـ`:id` عشان الشاشة الواحدة تتحسب مرة واحدة،
 * مش مرة لكل فاتورة.
 */
export function screenOf(pathname: string): string {
  const path = String(pathname ?? "").split("?")[0] ?? "";
  return path
    .split("/")
    .map((part) => (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(part) || /^\d+$/.test(part) ? ":id" : part))
    .join("/");
}

/** إضافة تنقل للسجل، مع الحفاظ على آخر `cap` بس. */
export function pushNav(list: NavEntry[], entry: NavEntry, cap: number = NAV_CAP): NavEntry[] {
  const next = [...list, entry];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

export function readNavList(): NavEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is NavEntry =>
        !!r && typeof r === "object" && typeof (r as NavEntry).ms === "number" && typeof (r as NavEntry).to === "string",
    );
  } catch {
    return [];
  }
}

function writeNavList(list: NavEntry[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* التخزين مقفول أو اتملى: القياس مساعدة، مش سبب لكسر حاجة */
  }
}

export interface ScreenStats {
  screen: string;
  /** آخر زمن اتحسب للشاشة. */
  last: number;
  avg: number;
  worst: number;
  count: number;
}

/** آخر/متوسط/أسوأ زمن لكل شاشة، الأبطأ في المتوسط الأول. */
export function navStats(list: NavEntry[]): ScreenStats[] {
  const byScreen = new Map<string, NavEntry[]>();
  for (const e of list) {
    const screen = screenOf(e.to);
    const rows = byScreen.get(screen);
    if (rows) rows.push(e);
    else byScreen.set(screen, [e]);
  }
  const out: ScreenStats[] = [];
  for (const [screen, rows] of byScreen) {
    const ms = rows.map((r) => r.ms);
    out.push({
      screen,
      last: ms[ms.length - 1] ?? 0,
      avg: Math.round(ms.reduce((a, b) => a + b, 0) / ms.length),
      worst: Math.max(...ms),
      count: ms.length,
    });
  }
  return out.sort((a, b) => b.avg - a.avg || a.screen.localeCompare(b.screen));
}

/** نص جاهز للنسخ/الإرسال: سطر لكل شاشة. */
export function navReport(list: NavEntry[]): string {
  const stats = navStats(list);
  if (stats.length === 0) return "مفيش تنقلات متسجلة";
  const lines = stats.map((s) => `${s.screen}: آخر ${s.last} · متوسط ${s.avg} · أسوأ ${s.worst} · ${s.count} مرة`);
  return [`قياسات التنقل (آخر ${list.length} تنقل، بالمللي ثانية)`, ...lines].join("\n");
}

let pending: NavEntry[] | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * آخر لحظة اتنقل فيها بين شاشتين. التنزيل في الخلفية بيقرا الرقم ده عشان ما يشتغلش وهو بيتنقل:
 * على شبكة الموبايل طلب واحد كبير بياكل الرابط كله.
 */
let lastNavAt = 0;
export function lastNavigationAt(): number {
  return lastNavAt;
}

/** تسجيل تنقل واحد. الكتابة بتتأجل شوية عشان مجموعة تنقلات تتكتب مرة واحدة. */
export function recordNav(from: string, to: string, ms: number): void {
  lastNavAt = Date.now();
  const entry: NavEntry = { at: Date.now(), from: screenOf(from), to, ms: Math.round(ms) };
  pending = pushNav(pending ?? readNavList(), entry);
  if (timer !== null) return;
  timer = setTimeout(() => {
    timer = null;
    const list = pending;
    pending = null;
    if (list) writeNavList(list);
  }, 600);
}

/**
 * ربط العدّاد بالراوتر: البداية عند الضغط (onBeforeNavigate)، والنهاية عند أول رسم للشاشة الجديدة
 * (onRendered). التسجيل مرة واحدة لكل تنقل — أي حدث رسم تاني بيتساب.
 */
export function watchNavigation(router: {
  subscribe: (event: "onBeforeNavigate" | "onRendered", cb: (e: unknown) => void) => () => void;
}): void {
  if (typeof window === "undefined" || typeof performance === "undefined") return;
  let start: { at: number; from: string } | null = null;
  router.subscribe("onBeforeNavigate", (e) => {
    const ev = e as { fromLocation?: { pathname?: string }; toLocation?: { pathname?: string } } | null;
    start = { at: performance.now(), from: ev?.fromLocation?.pathname ?? "" };
  });
  router.subscribe("onRendered", (e) => {
    if (!start) return;
    const ev = e as { toLocation?: { pathname?: string } } | null;
    const to = ev?.toLocation?.pathname ?? "";
    if (!to) return;
    const elapsed = performance.now() - start.at;
    const from = start.from;
    start = null;
    recordNav(from, to, elapsed);
  });
}

/**
 * اسم الشاشة بالعربي من مسارها.
 *
 * شاشة «قياسات التنقل» كانت بتعرض `/new-invoice` و`/product-movement` و`/install-stats` لصاحب محل
 * مصري (٢٣ ديسمبر ٢٠٢٦). الخريطة في مكان واحد: أي مسار جديد يتضاف هنا مرة واحدة، واللي مش معروف
 * بيرجع زي ما هو بدل ما يختفي.
 */
export const SCREEN_NAMES: Record<string, string> = {
  "/": "الرئيسية",
  "/invoices": "الفواتير",
  "/invoice": "فاتورة",
  "/statement": "كشف حساب",
  "/new-invoice": "فاتورة جديدة",
  "/invoice/:id": "فاتورة",
  "/statement/:kind/:id": "كشف حساب",
  "/parties": "العملاء والموردين",
  "/products": "الأصناف",
  "/item-search": "بحث الأصناف",
  "/inventory": "المخزون",
  "/warehouses": "المخازن والتحويلات",
  "/product-movement": "حركة صنف",
  "/collections": "التحصيلات",
  "/accounts": "الحسابات",
  "/payments": "السندات",
  "/expenses": "المصروفات",
  "/reports": "التقارير",
  "/profits": "الأرباح",
  "/profit-rank": "ترتيب الأرباح",
  "/custody": "العهدة والسلف",
  "/cheques": "الشيكات",
  "/visits": "الزيارات",
  "/orders": "الطلبيات",
  "/new-order": "طلبية جديدة",
  "/quotations": "عروض الأسعار",
  "/price-lists": "قوائم الأسعار",
  "/promotions": "عروض الكميات",
  "/reminders": "التذكيرات",
  "/notifications": "التنبيهات",
  "/settings": "الإعدادات",
  "/backup": "النسخة الاحتياطية",
  "/activity": "سجل النشاط",
  "/uncosted": "أصناف من غير تكلفة",
  "/balance-audit": "فحص الأرصدة",
  "/install-stats": "الأجهزة",
  "/permissions": "الصلاحيات",
  "/companies": "الشركات والفروع",
  "/activation-requests": "طلبات التفعيل",
  "/about": "عن البرنامج",
};

export function screenName(path: string): string {
  const clean = String(path ?? "").split("?")[0] ?? "";
  const exact = SCREEN_NAMES[clean];
  if (exact) return exact;
  // مسار فيه معرّف: /statement/customers/abc-123 و/invoice/9f2 — الاسم من أول جزئين.
  const parts = clean.split("/").filter(Boolean);
  const head = `/${parts[0] ?? ""}`;
  if (SCREEN_NAMES[head]) return SCREEN_NAMES[head] as string;
  const two = `/${parts.slice(0, 2).join("/")}`;
  return SCREEN_NAMES[two] ?? clean;
}
