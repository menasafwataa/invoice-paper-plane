import { supabase } from "@/integrations/supabase/client";
import { isOnline } from "./offline-errors";
import { saveLocalSession, storedSession } from "./auth-session";
import { setLocalOnlyByUser } from "./local-only";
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
  /**
   * **معرّف الجهاز بيتولد مرة واحدة وما يتغيّرش أبدًا** (٢٥ ديسمبر ٢٠٢٦، قياس مينا: بيانات مكتوبة
   * تحت `local-my3aa40y-…` والجلسة بقت `local-my3b21fr-…` في نفس الفتحة ⇒ التقارير صفر، القايمة
   * «مفيش فواتير»، الرئيسية صفر، و«الرصيد غير متاح»).
   *
   * الدالة كانت بتولّد معرّف جديد **كل نداء**، فأي نداء تاني في نص الشغل (بعد ما قراءة الجلسة
   * تفشل لحظة، أو تاب تاني) كان بيعمل شركة جديدة — وكل اللي اتكتب قبل كده يبقى غير مرئي.
   * المفتاح ده بيتكتب أول مرة بس، وكل نداء بعده بيرجّع نفس المعرّف.
   */
  const existing = readDeviceId() ?? localIdFromSession();
  const id = existing ?? `local-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  if (!existing) writeDeviceId(id);
  setLocalOnlyByUser(true);
  saveLocalSession(id);
  // الشركة والفرع بيتولّدوا على الجهاز: مفيش شاشة تقول «مش معروف» لصاحب الجهاز.
  seedLocalScope(id);
  return { userId: id };
}

/** مفتاح معرّف الجهاز: بيتكتب أول مرة، وما بيتمسحش إلا بمسح بيانات البرنامج. */
const DEVICE_ID_KEY = "local-device-id:v1";

function readDeviceId(): string | null {
  try {
    const raw = localStorage.getItem(DEVICE_ID_KEY);
    if (raw && /^local-/.test(raw)) return raw;
  } catch {
    /* التخزين مقفول: بنجرّب الكوكي */
  }
  /**
   * **الكوكي احتياطي للمعرّف** (٢٦ ديسمبر ٢٠٢٦، بعد ما المراجع شاف ٤ معرّفات في ٤ جلسات):
   * لو `localStorage` مش متاح (وضع خاص، أو المتصفح مسحه)، الدالة كانت بترجّع `null` فبيتولّد معرّف
   * جديد **وكل شغل المستخدم يبقى تحت معرّف تاني**. الكوكي بيفضل بعد قفل التاب وبيتحفظ مع البروفايل،
   * فالمعرّف يفضل واحد.
   */
  try {
    const m = typeof document !== "undefined" ? document.cookie.match(/(?:^|;\s*)mandoob_device_id=([^;]+)/) : null;
    const v = m && m[1] ? decodeURIComponent(m[1]) : "";
    if (v && /^local-/.test(v)) {
      try {
        localStorage.setItem(DEVICE_ID_KEY, v);
      } catch {
        /* يفضل في الكوكي */
      }
      return v;
    }
  } catch {
    /* مفيش كوكي */
  }
  return null;
}

function writeDeviceId(id: string): void {
  try {
    if (typeof document !== "undefined") {
      const year = 60 * 60 * 24 * 365;
      document.cookie = `mandoob_device_id=${encodeURIComponent(id)}; max-age=${year}; path=/; SameSite=Lax`;
    }
  } catch {
    /* مفيش كوكي: التخزين المحلي بيكفي */
  }
  try {
    localStorage.setItem(DEVICE_ID_KEY, id);
  } catch {
    /* مش قادر يكتب: الجلسة نفسها بتحمل المعرّف، والنداء الجاي بياخده منها */
  }
}

/** الجلسة المحفوظة لو كانت محلية — القراءة اللي بعدها بترجع نفس المعرّف حتى لو المفتاح الأساسي ضاع. */
function localIdFromSession(): string | null {
  const id = storedSession()?.user?.id;
  return id && /^local-/.test(id) ? id : null;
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
