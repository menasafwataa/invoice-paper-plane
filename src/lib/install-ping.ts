import { supabase } from "@/integrations/supabase/client";
import { deviceId } from "@/lib/device-id";
import { activeCompanyId } from "@/lib/scope";

const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/**
 * A silent count of how many phones have the app on them, and which version each one opened.
 * Nothing about the shop, the customers or the invoices goes out: a random id made once on this
 * phone, the platform, and the app version. It never shows a message, never blocks a screen, and a
 * failure is ignored — nobody sees it.
 */
function platform(): string {
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  try {
    return cap?.getPlatform?.() ?? "web";
  } catch {
    return "web";
  }
}

/** The version this copy of the app was built from, never empty (the counter needs a real value). */
export function appVersion(): string {
  const fromBuild = String((import.meta.env["VITE_COMMIT"] as string | undefined) ?? "").trim();
  return fromBuild || "غير معروف";
}

/**
 * One row per phone per version: updating the app adds the new version beside the old one, so the
 * owner sees every version that actually ran, not just the last one.
 *
 * The request has to wait for the stored session first. Fired before it is restored, the insert goes
 * out with no signed-in user, `my_company_id()` comes back empty and the database refuses it — which
 * is exactly why the counter stayed at zero on the first build.
 */
/**
 * نتيجة المحاولة: **اتكتبت** · **جرّب تاني** (لسه مفيش جلسة/شركة، أو الشبكة وقعت) · **بلاش** (رفض صلاحيات).
 *
 * الرفض (403 / `42501`) مش خطأ شبكة: إعادة المحاولة عليه ٥ مرات في كل فتح كانت بتبعت ٥ طلبات
 * مرفوضة على شبكة ضعيفة من غير أي فايدة (٢٠ ديسمبر ٢٠٢٦).
 */
export type PingOutcome = "sent" | "retry" | "stop";

/** هل الخطأ رفض صلاحيات (ما يتعادش) ولا حاجة عابرة (تتعاد)؟ */
export function pingOutcomeFor(error: unknown): PingOutcome {
  if (!error) return "sent";
  const e = error as { code?: string; status?: number; message?: string } | null;
  const code = String(e?.code ?? "");
  const status = Number(e?.status ?? 0);
  const text = String(e?.message ?? "");
  if (status === 403 || status === 401 || code === "42501" || code === "PGRST301" || /row-level security|permission denied|jwt/i.test(text)) {
    return "stop";
  }
  return "retry";
}

export async function pingInstall(): Promise<PingOutcome> {
  const id = deviceId();
  if (!id) return "stop";
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return "retry";
    /**
     * **مفيش شركة في العدّاد** (٢٥ ديسمبر ٢٠٢٦، قرار مينا: «العدّاد للبرنامج مش للسيرفر»).
     * العدّاد بيبعت: معرّف عشوائي + المنصة + الإصدار. **بس.** مفيش `company_id`، ومفيش أي بيانات
     * عمل (أسماء/مبالغ/أعداد فواتير) — الشركة دي بيانات صاحب الحساب ومش محتاجينها عشان نعدّ جهاز.
     * الدالة `record_install_ping` أصلًا بتاخد تلات باراميترز بس، والشركة بتتحدد جوّاها لو احتاجتها
     * القاعدة.
     */
    if (!activeCompanyId()) return "retry";
    // **دالة السيرفر بدل الـupsert المباشر** (٢٠ ديسمبر ٢٠٢٦): الصف اللي بيتعارض معاه الـupsert
    // مش مرئي للمستخدم تحت سياسة الـSELECT (محتاجة `is_company_admin` و`show_install_stats`)،
    // فأول ping لشركة بيعدّي والتاني بيرجع 42501 — والعدّاد بيسجل صف واحد لكل جهاز في أحسن حال.
    // `record_install_ping` SECURITY DEFINER بتعمل نفس الـupsert بصلاحية المالك، وباراميترزها
    // تلاتة بس: p_device_id · p_platform · p_app_version. **مفيش p_company_id** — الدالة بتجيب
    // الشركة من `my_company_id()` جوّه وترفض لو رجعت null.
    const { error } = await supabase.rpc("record_install_ping" as never, {
      p_device_id: id,
      p_platform: platform(),
      p_app_version: appVersion(),
    } as never);
    if (error) {
      const code = String((error as { code?: string }).code ?? "");
      // الدالة لسه ما اتنزلتش على القاعدة: بنكمّل بالـupsert القديم بدل ما نقفل العدّاد خالص.
      /**
       * **مفيش upsert بديل** (٢٥ ديسمبر ٢٠٢٦): البديل القديم كان بيبعت `company_id` — وده بيانات
       * الشركة. القاعدة الجديدة: العدّاد مابيبعتش أي حاجة عن الحساب. فلو الدالة مش موجودة على
       * القاعدة، العدّاد بيسكت (ومحدش يشوف حاجة) — والأرقام ما بتتلوثش ببيانات عمل.
       */
      return pingOutcomeFor(error);
    }
    return "sent";
  } catch (e) {
    // Silent on purpose: no toast, no console noise. Only a permission refusal stops the retries.
    return pingOutcomeFor(e);
  }
}
