import { isNetworkFailure } from "./offline-errors";

/**
 * **«حذف بياناتي» ما يتقطعش** (٣٠ ديسمبر ٢٠٢٦، عيبان ٤٨ و٥٢: نداء RPC واحد بلا تقسيم ولا مهلة
 * ممتدة، فبيقطع على بيانات بحجم بيانات مينا).
 *
 * القاعدة اللي مينا طلبها في الحذف: **التأكيد بالكلمة يفضل زي ما هو**، واللي بيتغيّر هو المقاومة
 * للقطع. الحذف نفسه **متكرر بأمان**: النداء التاني على بيانات اتمسحت بيمسح صفر ويرجّع نجاح، فإعادة
 * النداء بعد انقطاع مش بتخسر ولا بتكرر حاجة.
 *
 * اللي بيتعاد: الانقطاع (شبكة/مهلة/إلغاء من السيرفر بسبب مدة التنفيذ). اللي **ما بيتعادش**: رفض
 * حقيقي (صلاحية، حساب مش موجود، دالة مش موجودة) — إعادة نداء مرفوض بتضيّع وقت المستخدم وبتخفي السبب.
 */
export const DELETE_ATTEMPTS = 4;

/** خطأ يعني «السيرفر قطع النداء» مش «السيرفر رفض». */
export function isInterruptedDelete(e: unknown): boolean {
  const err = e as { code?: string | number | null; message?: string; details?: string; hint?: string } | null;
  const code = String(err?.code ?? "");
  // 57014 = statement timeout في Postgres، وPGRST301 انتهت مهلة الـJWT، و504 من البوابة.
  if (code === "57014" || code === "PGRST301" || code === "504") return true;
  const text = `${err?.message ?? ""} ${err?.details ?? ""} ${err?.hint ?? ""}`;
  if (/statement timeout|canceling statement|timeout|timed out|gateway|ECONNRESET|socket hang up/i.test(text)) return true;
  if (/^(AbortError|TimeoutError)$/.test(String((e as { name?: string } | null)?.name ?? ""))) return true;
  return isNetworkFailure(e);
}

/**
 * بيعيد النداء لحد `attempts` مرة، وبينتظر بينهم (خطّي: ١٫٥ث · ٣ث · ٤٫٥ث).
 * بيرمي آخر خطأ لو كله فشل، أو أول خطأ لو كان رفضًا حقيقيًا.
 */
export async function runDeleteWithRetry(
  /** أي حاجة بتتـ`await` (supabase بترجّع thenable مش Promise). */
  call: () => PromiseLike<{ error?: unknown } | unknown> | Promise<{ error?: unknown } | unknown>,
  options: { attempts?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const attempts = Math.max(1, Number(options.attempts) || DELETE_ATTEMPTS);
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let last: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = (await call()) as { error?: unknown } | null | undefined;
      const error = result && typeof result === "object" ? result.error : undefined;
      if (!error) return;
      last = error;
      if (!isInterruptedDelete(error)) throw error;
    } catch (e) {
      last = e;
      if (!isInterruptedDelete(e)) throw e;
    }
    if (attempt < attempts) await wait(1500 * attempt);
  }
  throw last ?? new Error("delete failed");
}
