import { supabase } from "@/integrations/supabase/client";
import { isOnline } from "./offline-errors";
import { saveLocalSession, storedSession } from "./auth-session";
import { setLocalOnly } from "./local-only";
import { seedLocalScope } from "./scope";
import { ensureMyCompany } from "./data";

/**
 * الدخول الفوري: أي حد يفتح البرنامج يبقى جوه على طول، من غير إيميل ولا رقم ولا كود.
 *
 * الحساب ده حساب حقيقي في Supabase (anonymous user) ليه نفس صلاحية أي مستخدم مسجّل، فالفواتير
 * والأصناف والحسابات بتتكتب على شركته زي أي حد تاني. مش محتاج نت بعد أول مرة: الجلسة بتتحفظ على
 * الجهاز، والبرنامج بيفتح منها أوفلاين زي ما كان.
 *
 * الحد الحقيقي: الحساب مربوط بالجهاز. مسح بيانات البرنامج أو تركيب البرنامج على موبايل تاني بيعمل
 * حساب جديد وشركة جديدة، والبيانات القديمة بتفضل على السيرفر ومش بتضيع، لكن الوصول ليها بيحتاج
 * بريد أو رقم يتربط بالحساب. ده اللي بيعمله التنبيه اللي بعد أسبوع.
 */
export type AnonEntry = { userId: string } | { error: "offline" | "disabled" | "failed"; detail?: string };

/**
 * المستخدم المحلي: بيتعمل على الجهاز، بيتكتب كجلسة، والوضع المحلي بيتثبّت — **من غير أي `await`**.
 */
export function startLocalSession(now = Date.now()): { userId: string } {
  const id = `local-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  setLocalOnly(true);
  saveLocalSession(id);
  // الشركة والفرع بيتولّدوا على الجهاز: مفيش شاشة تقول «مش معروف» لصاحب الجهاز.
  seedLocalScope(id);
  return { userId: id };
}

export async function startAnonymousSession(): Promise<AnonEntry> {
  const stored = storedSession();
  if (stored?.user?.id) return { userId: stored.user.id };
  return startLocalSession();
}

/**
 * حساب سيرفر (Supabase anonymous). **مش بيدخل من مسار أول فتح** — مينا قرر إن البرنامج محلي
 * بالكامل، والدخول بالإيميل والانضمام بكود شركة هما الوحيدين اللي محتاجين سيرفر. سايبينه هنا
 * للاتنين دول، ومش بيتنادى في «ابدأ على الجهاز ده».
 */
export async function startServerAnonymousSession(): Promise<AnonEntry> {
  if (!isOnline()) return { error: "offline" };
  try {
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) {
      // The project can refuse this until anonymous sign-ins are switched on in the dashboard.
      const text = `${error.message ?? ""}`;
      const disabled = /anonymous|not enabled|disabled|provider/i.test(text);
      return { error: disabled ? "disabled" : "failed", detail: text };
    }
    const id = data.user?.id;
    if (!id) return { error: "failed", detail: "no user" };
    // الشركة بتتعمل في نفس اللحظة، عشان ما فيش شاشة تشوف «لا توجد شركة مرتبطة بالحساب».
    await ensureMyCompany();
    return { userId: id };
  } catch (e) {
    return { error: "failed", detail: e instanceof Error ? e.message : String(e) };
  }
}

// v2: devices that opened the app while the switch was off had this marked and never retried.
const AUTO_KEY = "anon-entry-auto-v2";

/**
 * الدخول الفوري بيتجرب مرة واحدة بس على الجهاز. بعدها الشاشة العادية هي اللي بتظهر، عشان اللي
 * عنده حساب قديم (بريد وكلمة سر) يقدر يدخل بيه بدل ما يتعمل له حساب جديد فاضي.
 */
export function shouldAutoEnter(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) === null;
  } catch {
    // جهاز مش قادر يقرأ التخزين: منعرضش دخول تلقائي، لأننا مش عارفين إذا كان اتجرب قبل كده.
    return false;
  }
}

/** بيتسجل بعد ما الدخول التلقائي ينجح أو المستخدم يختار الدخول بالبريد. */
export function markAutoTried(now = Date.now()): void {
  try {
    localStorage.setItem(AUTO_KEY, String(now));
  } catch {
    /* لو ما اتسجلش، الشاشة هتحاول تاني في الفتحة الجاية. مش خطر. */
  }
}
