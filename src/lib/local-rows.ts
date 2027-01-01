import { useQuery } from "@tanstack/react-query";
import { currentUid, readAll, type ReadKind } from "./read-all";
import { readOfflineEntry } from "./offline-cache";

/**
 * **صفوف الجهاز للشاشة اللي في الوضع المحلي** (٢٥ ديسمبر ٢٠٢٦).
 *
 * الشاشات كانت بتفتح استعلامات سيرفر حتى في الوضع المحلي: شاشة الفاتورة لوحدها كانت ٧ استعلامات،
 * وكل واحد بيتكرر ٣ مرات (`retry: count < 2` في `router.tsx`) ⇒ ~٣٨ طلب في ٤ ثواني على شاشة واقفة،
 * وكلهم بيفشلوا أو بيرجعوا فاضي. القاعدة اللي مينا قالها: **في الوضع المحلي صفر طلبات**، والبيانات
 * من مخزن الجهاز (`readAll` بيتعامل مع المحفوظ + الطابور + المحذوف).
 */
export function useLocalRows<T>(kind: ReadKind, enabled: boolean) {
  return useQuery<T[]>({
    queryKey: ["local-rows", kind],
    queryFn: async () => (await readAll(kind)) as T[],
    enabled,
    staleTime: 5_000,
    retry: false,
    networkMode: "always",
  });
}

/**
 * **الفرق بين «لسه ما نزلتش» و«نزلت وفاضية»** (٢٧ ديسمبر ٢٠٢٦، مينا: فاتورة 66720 طلعت «الحساب السابق»
 * بالفواتير لوحدها).
 *
 * `readAll` بترجّع `[]` في الحالتين: المفتاح مش مكتوب أصلًا (القايمة عمرها ما نزلت على الجهاز) والمفتاح
 * مكتوب بقايمة فاضية (نزلت والسيرفر قال «مفيش»). الكتابة بتفرّق بينهم فعلًا: `writeSnapshotNow` بتكتب
 * `[]` لما الكويري ينجح ويرجع فاضي، وما بتكتبش حاجة لما القايمة `isNotLoaded`. القارئ هو اللي كان
 * بيخلط. الدالة دي بترجّع `undefined` للمفتاح الغايب، و`[]` للموجود الفاضي.
 */
export async function readLocalRowsExact<T>(kind: ReadKind): Promise<T[] | undefined> {
  if (kind === "invoices") return (await readAll(kind)) as T[];
  const user = await currentUid();
  const saved = await readOfflineEntry<unknown>(kind, user ?? null).catch(() => undefined);
  if (saved === undefined) return undefined;
  const rows = Array.isArray(saved) ? (saved as T[]) : saved && typeof saved === "object" ? [saved as T] : [];
  // الطابور فوق المحفوظ، زي `readAll` بالحرف — عشان الرقم ما يختلفش بين الشاشتين.
  const merged = await readAll(kind).catch(() => rows as unknown[]);
  return (merged as T[]).length >= rows.length ? (merged as T[]) : rows;
}

/** نفس الشيء كـhook: `data === undefined` معناها القايمة لسه ما نزلتش. */
export function useLocalRowsExact<T>(kind: ReadKind, enabled: boolean) {
  return useQuery<T[] | undefined>({
    queryKey: ["local-rows-exact", kind],
    queryFn: async () => (await readLocalRowsExact<T>(kind)) as T[] | undefined,
    enabled,
    staleTime: 5_000,
    retry: false,
    networkMode: "always",
  });
}
