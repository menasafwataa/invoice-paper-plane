import { supabase } from "@/integrations/supabase/client";
import { isOnline } from "./offline-errors";

/**
 * جهاز واحد لكل حساب.
 *
 * الجلسة بتاعة الجهاز ده ليها معرّف بيتحفظ على الجهاز، وكل تسجيل دخول بيستولي على صف
 * user_active_session بتاع المستخدم ويكتب المعرّف ده. أي جهاز تاني بيسجّل بعده بيكتب معرّفه هو،
 * والجهاز القديم لما يقرأ الصف ويلاقي معرّف مختلف بيسجّل خروج ويقول للمستخدم إن حد سجّل من جهاز تاني.
 *
 * القاعدة اللي مينفعش تتكسر: فشل القراءة (مفيش شبكة، أو الطلب اتأخر) مش دليل على حاجة. مفيش خروج
 * غير لما قراءة ناجحة ترجّع معرّف مختلف، عشان الجهاز اللي من غير نت مايتقفلش على صاحبه.
 */

const SESSION_KEY = "active-session-id";
const DEVICE_KEY = "install-device-id";
/** علامة بتتقري في شاشة الدخول عشان تقول للمستخدم هو اتطرد ليه. */
export const KICKED_KEY = "session-kicked";

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch {
    /* قديم أو محجوب: البديل تحت */
  }
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** معرّف جلسة الجهاز ده، بيتعمل أول مرة وبيفضل زي ما هو. */
export function mySessionId(): string {
  try {
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) return saved;
    const made = newId();
    localStorage.setItem(SESSION_KEY, made);
    return made;
  } catch {
    return "";
  }
}

function deviceLabel(): string {
  try {
    const id = localStorage.getItem(DEVICE_KEY) ?? "";
    const kind = /Android/i.test(navigator.userAgent) ? "أندروید" : "متصفح";
    return id ? `${kind} ${id.slice(0, 8)}` : kind;
  } catch {
    return "جهاز";
  }
}

type Rows = { from: (table: string) => any };

/** استيلاء الجهاز ده على الجلسة. بيتنادى بعد تسجيل دخول ناجح. */
export async function claimActiveSession(): Promise<boolean> {
  const id = mySessionId();
  if (!id) return false;
  try {
    const { error } = await (supabase as unknown as { rpc: (fn: string, args: unknown) => Promise<{ error: unknown }> }).rpc(
      "claim_session",
      { p_session_id: id, p_device: deviceLabel() },
    );
    return !error;
  } catch {
    return false;
  }
}

export type ActiveState = "mine" | "other" | "unknown";

/**
 * مين صاحب الجلسة دلوقتي.
 *
 * "unknown" معناها مقدرناش نعرف (شبكة، صلاحية، صف لسه مش موجود) ومالهاش أي أثر: مفيش خروج.
 */
export async function activeSessionState(): Promise<ActiveState> {
  const mine = mySessionId();
  if (!mine || !isOnline()) return "unknown";
  try {
    const { data, error } = await (supabase as unknown as Rows)
      .from("user_active_session")
      .select("session_id")
      .maybeSingle();
    if (error) return "unknown";
    const theirs = (data as { session_id?: string } | null)?.session_id;
    if (!theirs) return "unknown";
    return theirs === mine ? "mine" : "other";
  } catch {
    return "unknown";
  }
}

/** أول مرة بعد التحديث: لو مفيش صف خالص، الجهاز ده يستولي عليه من غير ما يزعّل جهاز تاني. */
export async function claimIfNobodyYet(): Promise<void> {
  if (!isOnline()) return;
  try {
    const { data, error } = await (supabase as unknown as Rows)
      .from("user_active_session")
      .select("session_id")
      .maybeSingle();
    if (error) return;
    if (!(data as { session_id?: string } | null)?.session_id) await claimActiveSession();
  } catch {
    /* مفيش شبكة: مش مشكلة، المحاولة الجاية */
  }
}

/** علامة الطرد، بتتقرا في شاشة الدخول مرة واحدة. */
export function readKicked(): boolean {
  try {
    return localStorage.getItem(KICKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setKicked(on: boolean): void {
  try {
    if (on) localStorage.setItem(KICKED_KEY, "1");
    else localStorage.removeItem(KICKED_KEY);
  } catch {
    /* مساحة مش متاحة: الرسالة مش هتظهر، والدخول شغال */
  }
}
