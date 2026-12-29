import { useMemo, useSyncExternalStore } from "react";

/**
 * **الأصناف اللي اتسجل لها رصيد بإيد المستخدم** (٢٩ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * «الرصيد مش متسجل» كان بيتحدد من الفواتير والجرد بس (`everRecorded` في `pending.ts`). فصنف عدّلت
 * كميته بإيدك من كارت الصنف لصفر — تغيير حقيقي، وحركة `kind: "manual"` مكتوبة في السجل — كان لسه
 * بيتقال عليه «الرصيد مش متسجل» بدل «خلص من المخزون»، وعداد «خلص من المخزون» ما بيعدّهوش.
 *
 * القاعدة اللي مينا طلبها: العدّاد يتحدّث **لحظة تغيير الكمية**، مش بقراءة سجل الحركات كله في هوك
 * الأصناف (شاشة الأصناف بتتحارب على السرعة، وسجل الحركات بيتقرا لكل صنف على حدة).
 *
 * التخزين على الجهاز ومفتاحه لكل مستخدم، زي أوقات الجرد (`stock-count-times.ts`): جهاز فيه أكتر من
 * حساب ما يورّثش تعديل حساب تاني.
 */
const KEY = (userId: string) => `stock-recorded:v1:${userId}`;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const l of listeners) l();
}

function readRaw(userId: string | null | undefined): Record<string, number> {
  if (!userId || typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(KEY(userId));
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** الأصناف اللي رصيدها اتسجل بإيد المستخدم على الجهاز ده. */
export function recordedOf(userId: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(readRaw(userId))) if (id) out.add(id);
  return out;
}

/**
 * يسجّل إن رصيد الأصناف دي اتكتب فعلًا. بتتنادى **مع** تغيير الكمية نفسه، فمفيش قراءة للسجل بعدها.
 * لو التخزين رفض، بنرجّع الأصناف اللي ما اتسجلتش — الشاشة تقدر تقولها للمستخدم لو حبّت.
 */
export function rememberRecorded(userId: string | null | undefined, ids: string[]): string[] {
  if (!userId || typeof localStorage === "undefined" || ids.length === 0) return [...ids];
  try {
    const all = readRaw(userId);
    const at = Date.now();
    for (const id of ids) if (id) all[id] = at;
    localStorage.setItem(KEY(userId), JSON.stringify(all));
    notify();
    return [];
  } catch {
    return [...ids];
  }
}

/** الأصناف المسجّلة كحالة React: شاشة الأصناف بتعيد الرسم أول ما رصيد يتكتب بإيد المستخدم. */
export function useRecordedProducts(userId: string | null | undefined): Set<string> {
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
    () => 0,
  );
  return useMemo(() => recordedOf(userId), [userId, v]);
}
