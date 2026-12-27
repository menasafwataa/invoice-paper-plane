import { cacheScope, scopeUser } from "./scope";

/**
 * **لقطة صغيرة للرئيسية** (٢٧ ديسمبر ٢٠٢٦، مينا: «عايز البرنامج يظهر في خلال ثانية واحدة»).
 *
 * الرئيسية بتحسب «بيع اليوم» و«بيع الشهر» و«مستحقات العملاء/الموردين» و«آخر المستندات» من
 * مستندات الجهاز كلها. أول فتح على جهاز فيه ١٠٨٠٠ فاتورة و٥٤ ألف بند معناه قراءة عشرات الميجابايت
 * وحساب على كل صفوفها قبل ما رقم واحد يظهر. اللقطة دي بتتكتب **مع كل حفظ** (بعد ما الأرقام تتحسب)،
 * والرئيسية بترسم منها على طول في أول رسم — صغيرة (كيلوبايت واحد) ومفيش فيها أي حساب.
 *
 * القاعدة اللي بتحكم: اللقطة **ما بتغيّرش رقم**، بتعرض آخر رقم محسوب بنفس الحساب. أول ما الحساب
 * الحي يخلص، الشاشة بتستبدلها بيه في نفس اللحظة.
 */

export type SnapshotSplit = { sales: number; returns: number; net: number };
export type SnapshotSide = { owed: number; credit: number; net: number };

export type HomeSnapshot = {
  /** وقت الحساب (ms). الأقدم من يوم كامل بيتعرض كرقم قديم مع تاريخه. */
  at: number;
  day: SnapshotSplit;
  month: SnapshotSplit;
  customers: SnapshotSide;
  suppliers: SnapshotSide;
};

const KEY_PREFIX = "home-snapshot-v1:";

function key(): string {
  return `${KEY_PREFIX}${cacheScope(scopeUser())}`;
}

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function split(value: unknown): SnapshotSplit {
  const raw = (value ?? {}) as Record<string, unknown>;
  return { sales: finite(raw["sales"]), returns: finite(raw["returns"]), net: finite(raw["net"]) };
}

function side(value: unknown): SnapshotSide {
  const raw = (value ?? {}) as Record<string, unknown>;
  return { owed: finite(raw["owed"]), credit: finite(raw["credit"]), net: finite(raw["net"]) };
}

/**
 * آخر لقطة محفوظة، أو `null` لو مفيش. أي شكل غلط في التخزين بيرجع `null` — الشاشة بترجع للحساب
 * الحي، وما بتعرضش رقم مش مفهوم.
 */
export function readHomeSnapshot(): HomeSnapshot | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(key());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const at = finite(parsed["at"]);
    if (!at) return null;
    return {
      at,
      day: split(parsed["day"]),
      month: split(parsed["month"]),
      customers: side(parsed["customers"]),
      suppliers: side(parsed["suppliers"]),
    };
  } catch {
    return null;
  }
}

/** بيكتب اللقطة. أي فشل في التخزين (مساحة/وضع خاص) بيتبلع — دي لقطة سرعة، مش بيانات. */
export function writeHomeSnapshot(snapshot: Omit<HomeSnapshot, "at"> & { at?: number }): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(key(), JSON.stringify({ at: snapshot.at ?? Date.now(), ...snapshot }));
  } catch {
    /* التخزين ممتلئ أو مقفول: الشاشة بتفضل على الحساب الحي */
  }
}

/** بيمسح اللقطة — بيتنادى لما البيانات تتغيّر لدرجة إن الرقم القديم يبقى كذب (مسح البيانات/نسخة راجعة). */
export function forgetHomeSnapshot(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(key());
  } catch {
    /* مش مشكلة */
  }
}

/** هل اللقطة دي حديثة بما يكفي إننا نعرضها كرقم حالي؟ (يوم واحد) */
export function snapshotIsFresh(snapshot: HomeSnapshot, now = Date.now()): boolean {
  return now - snapshot.at < 24 * 60 * 60 * 1000;
}
