import { useMemo, useSyncExternalStore } from "react";

/**
 * **وقت كل عدّ معتمد** (٢٣ ديسمبر ٢٠٢٦، ٣١٨/٣٠٩).
 *
 * الرصيد المعروض = آخر عدّ معتمد + حركة المستندات اللي **بعده**. من غير الوقت ده، العدّ بيتحسب
 * مرتين (مرة كرقم مخزّن ومرة كحركة)، أو ما بيتحسبش خالص — وده اللي خلّى «اعتماد الجرد» يبان بايظ.
 *
 * التخزين على الجهاز، والمفتاح لكل مستخدم: جهاز فيه أكتر من حساب ما يورّثش عدّ حساب تاني.
 */
const KEY = (userId: string) => `stock-count-at:v1:${userId}`;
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

/** لحظة العدّ المعتمد لكل صنف (ms). */
export function countTimesOf(userId: string | null | undefined): Map<string, number> {
  const map = new Map<string, number>();
  for (const [id, at] of Object.entries(readRaw(userId))) {
    const n = Number(at);
    if (id && Number.isFinite(n)) map.set(id, n);
  }
  return map;
}

/** يسجّل عدّ صنف واحد (أو عدة أصناف) في نفس اللحظة. */
export function rememberCounts(userId: string | null | undefined, ids: string[], at = Date.now()): void {
  if (!userId || typeof localStorage === "undefined" || ids.length === 0) return;
  try {
    const all = readRaw(userId);
    for (const id of ids) if (id) all[id] = at;
    localStorage.setItem(KEY(userId), JSON.stringify(all));
    notify();
  } catch {
    /* التخزين رفض: الرقم المخزّن هو اللي بيظهر، مش العدّ */
  }
}

/**
 * **يسجّل العدّ ويتأكد إنه اتسجل فعلًا** (٢٦ ديسمبر ٢٠٢٦، vc386).
 *
 * القياس: شكوى مينا «اعتماد الجرد رجع على الجرد القديم» (٢١ ديسمبر ١٢:٣١ ص) و«خليت السالب صفر
 * ورجع بالسالب» (١:٤٧ ص). السبب إن وقت العدّ (`stock-count-at:v1:<user>`) ما كانش بيتسجل في
 * حالتين: مفيش `userId`، أو `localStorage` رفض. الكمية بتتحفظ والوقت ما بيتسجلش، فالشاشة بعد
 * الريلود تاخد مسار «مفيش عدّ» في `applySavedStockAfterCounts` وتضيف الحركة كلها تاني.
 *
 * الدالة دي بتقرا بعد ما تكتب وترجّع **الأصناف اللي وقتها ما اتسجلش** — الشاشة تقولهم للمستخدم
 * بصوت عالي بدل ما تعدّي عدّ نص.
 */
export function rememberCountsStrict(userId: string | null | undefined, ids: string[], at = Date.now()): string[] {
  if (!userId || typeof localStorage === "undefined" || ids.length === 0) return [...ids];
  rememberCounts(userId, ids, at);
  const saved = countTimesOf(userId);
  return ids.filter((id) => !saved.has(id));
}

/** لحظات العدّ كحالة React: الشاشات بتعيد الرسم أول ما يتسجّل عدّ جديد. */
export function useCountTimes(userId: string | null | undefined): Map<string, number> {
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
    () => 0,
  );
  return useMemo(() => countTimesOf(userId), [userId, v]);
}
