/**
 * **سجل رقم واحد من كل شاشة** (٢٨ ديسمبر ٢٠٢٦، مينا: «الشاشة الرئيسية تقرا من نفس المصدر» و«المخزون
 * يقرا من نفس المصدر»).
 *
 * الشاشات بتقرا نفس الدوال بالفعل (`displayedBalance` على `partyBalanceMapOf`، و`stockValue` على
 * `stockByWarehouse`) — بس «نفس الدالة» حاجة و«نفس الرقم» حاجة تانية: أي فرق في المدخلات (قايمة
 * ناقصة، مفتاح مختلف) بيبان رقمين. السجل ده بيكتب اللي كل شاشة عرضته، بنفس الشكل، عشان الفرق يتقاس
 * من برّه بدل ما يتخمّن.
 */
export interface NumbersTrace {
  at: number;
  screen: "home" | "parties" | "inventory" | "warehouses";
  kind: "customer" | "supplier" | "stock";
  /** الرقم المعروض على الشاشة. */
  value: number;
  /** عدد الصفوف اللي دخلت في الحساب. */
  rows: number;
  /** من فين الرقم: قاعدة الجهاز، مستندات، أو لقطة أول رسم. */
  source: string;
  /** للأصناف: عدد الأصناف اللي بلا سعر شراء (قيمتها مش محسوبة). */
  uncosted?: number;
  /** للكميات: مجموع الكمية اللي اتعرض. */
  qty?: number;
}

const KEY = (userId: string) => `numbers-trace-v1:${userId}`;
const MAX = 12;

export function noteNumbersTrace(userId: string | null | undefined, trace: NumbersTrace): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(KEY(userId));
    const prev = raw ? (JSON.parse(raw) as NumbersTrace[]) : [];
    const kept = Array.isArray(prev) ? prev.filter((t) => t && t.screen !== trace.screen) : [];
    const next = [trace, ...kept].slice(0, MAX);
    localStorage.setItem(KEY(userId), JSON.stringify(next));
  } catch {
    /* عدّاد تشخيص، مش جزء من الحساب */
  }
}

export function readNumbersTrace(userId: string): NumbersTrace[] {
  if (!userId || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY(userId));
    const parsed = raw ? (JSON.parse(raw) as NumbersTrace[]) : [];
    return Array.isArray(parsed) ? parsed.filter((t) => t && typeof t.at === "number") : [];
  } catch {
    return [];
  }
}

/**
 * **سجل سلسلة الحركة** (٢٨ ديسمبر ٢٠٢٦). البوابة قاست على ١٩٦ad21e إن «الرصيد بعد» في كل سطر = ٠
 * والافتتاحي لسه بيطبع رقم. الأرقام اللي الشاشة بتحسب منها (المخزّن، الافتتاحي، مجموع الحركات، عدد
 * السطور) مش ظاهرة على الشاشة، فبنكتبها هنا عشان تتقرا من الجهاز بدل ما تتخمّن.
 */
export interface MovementTrace {
  at: number;
  productId: string;
  /** الرصيد المخزّن اللي الشاشة بدأت منه. */
  stored: number;
  /** افتتاحي السلسلة كما حسبته `movementChain`. */
  opening: number;
  closing: number;
  /** المجموع اللي `unexplainedStock` طلع منه الفرق. */
  netAll: number;
  /** مجموع اللي في الفواتير المعروضة (بالوحدة الأساسية). */
  totalIn: number;
  totalOut: number;
  /** افتتاحي مسجّل في السجل (kind: opening) أو null. */
  recordedOpening: number | null;
  logRows: number;
  moveRows: number;
  chainRows: number;
  firstAfter: number | null;
  lastAfter: number | null;
  broken: boolean;
  /** آخر الحركات اللي السلسلة مشيت عليها: تاريخ وأثر، عشان يتعرف أي مستند هو اللي مش راضي يقفل. */
  moveSample?: Array<{ date: string; inQty: number; outQty: number; factor: number }>;
  /** آخر صفوف السجل اللي السلسلة حسبتها. */
  logSample?: Array<{ kind: string; before: number | null; after: number | null; at: string }>;
}

const MKEY = (userId: string) => `movement-trace-v1:${userId}`;

export function noteMovementTrace(userId: string | null | undefined, trace: MovementTrace): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(MKEY(userId));
    const prev = raw ? (JSON.parse(raw) as MovementTrace[]) : [];
    const kept = Array.isArray(prev) ? prev.filter((t) => t && t.productId !== trace.productId) : [];
    localStorage.setItem(MKEY(userId), JSON.stringify([trace, ...kept].slice(0, 12)));
  } catch {
    /* عدّاد تشخيص، مش جزء من الحساب */
  }
}

export function readMovementTrace(userId: string): MovementTrace[] {
  if (!userId || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(MKEY(userId));
    const parsed = raw ? (JSON.parse(raw) as MovementTrace[]) : [];
    return Array.isArray(parsed) ? parsed.filter((t) => t && typeof t.at === "number") : [];
  } catch {
    return [];
  }
}
