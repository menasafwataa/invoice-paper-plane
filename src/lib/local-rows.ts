import { useQuery } from "@tanstack/react-query";
import { readAll, type ReadKind } from "./read-all";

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
