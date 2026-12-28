import { supabase } from "@/integrations/supabase/client";
import { isNetworkFailure, isOnline, withDeadline } from "./offline-errors";

/**
 * The session that is already on the device, read straight from storage.
 *
 * Asking the auth API who is signed in is what sent a rep back to the login screen the moment the
 * connection went: an expired access token makes that call try to renew over the network, and with
 * no network it answers "nobody". The session saved on the phone is the answer, and it is here.
 */
export type StoredSession = {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  user?: { id?: string; email?: string };
};

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * **مفتاح الجلسة بيتقرا مرة واحدة** (٢٩ ديسمبر ٢٠٢٦).
 *
 * `sessionKeys` كانت بتسأل `supabase.auth.storageKey` في **كل** نداء، و`storedUserId()` بتتنادى مع
 * كل قراءة من المخزن — فمسار النسخة اليومية وحده كان بيعمل **٦٧** قراءة للعميل (قياس البوابة).
 * المفتاح ثابت للعميل، فبيتخزن أول مرة.
 */
let cachedStorageKey: string | null = null;
function ownStorageKey(): string | null {
  if (cachedStorageKey !== null) return cachedStorageKey;
  try {
    const own = (supabase.auth as unknown as { storageKey?: string }).storageKey;
    if (own) cachedStorageKey = own;
    return own ?? null;
  } catch {
    /* the client cannot even be built: the scan below still finds the session */
    return null;
  }
}

/** Every key the client may have written the session under (its own key first). */
function sessionKeys(store: Storage): string[] {
  const keys: string[] = [];
  const own = ownStorageKey();
  if (own) keys.push(own);
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && /^sb-.*-auth-token$/.test(key) && !keys.includes(key)) keys.push(key);
    }
  } catch {
    /* storage refused the scan */
  }
  return keys;
}

/** Who was signed in on this device, answered with no network and without waiting on anything. */
export function storedSession(): StoredSession | null {
  const store = storage();
  if (!store) return null;
  for (const key of sessionKeys(store)) {
    try {
      const raw = store.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredSession | null;
      if (parsed && (parsed.refresh_token || parsed.user?.id)) return parsed;
    } catch {
      /* an unreadable entry is not a session */
    }
  }
  return null;
}

/**
 * **الجلسة المحلية** (٢٣ ديسمبر ٢٠٢٦، قرار مينا: «البرنامج محلي بالكامل»).
 *
 * أول فتح على جهاز جديد كان بينادي `supabase.auth.signInAnonymously()` — يعني **حساب على السيرفر**
 * قبل ما أي شاشة تفتح. والسيرفر لما يقع، الشاشة تقول «تعذر الدخول الفوري. سجّل بالبريد الإلكتروني»
 * لصاحب محل معندوش حساب ولا نت. القاعدة اللي مينا قالها: أي حد ينزل البرنامج يشتغل على طول.
 *
 * فالمستخدم بقى بيتعمل **على الجهاز** بمعرّف `local-…`، والجلسة بتتكتب في نفس المكان اللي
 * `storedSession()` بيقرا منه — من غير أي نداء سيرفر. الدخول بالإيميل والانضمام بكود شركة هما
 * الوحيدين اللي محتاجين نت، ووقتها `forgetLocalSession()` بيمسح المحلية عشان الجلسة الحقيقية تاخد
 * مكانها.
 */
const LOCAL_SESSION_KEY = "sb-local-auth-token";

export function saveLocalSession(userId: string): void {
  const store = storage();
  if (!store) return;
  try {
    // الدور جوّه التوكن: الجهاز المحلي مالوش سيرفر يسأله «أنا مين»، وصاحب الجهاز هو المالك.
    store.setItem(LOCAL_SESSION_KEY, JSON.stringify({ user: { id: userId, role: "owner" }, local: true }));
  } catch {
    /* جهاز رافض التخزين: من غير جلسة، والبرنامج هيقول إنه مش قادر يحفظ */
  }
}

export function forgetLocalSession(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(LOCAL_SESSION_KEY);
  } catch {
    /* مش قادر يمسح: الجلسة الحقيقية بتتكتب في مفتاح العميل، والمحلية مش هتاخد مكانها */
  }
}

export function isLocalSession(userId: string | null | undefined): boolean {
  return typeof userId === "string" && userId.startsWith("local-");
}

export function storedUserId(): string | null {
  return storedSession()?.user?.id ?? null;
}

export function forgetStoredSession(): void {
  const store = storage();
  if (!store) return;
  for (const key of sessionKeys(store)) {
    try {
      store.removeItem(key);
    } catch {
      /* nothing more to do */
    }
  }
}

/** The server refused this session: a real answer, unlike a connection that was not there. */
export function isSessionRejection(e: unknown): boolean {
  const err = e as { status?: number; code?: string; message?: string } | null;
  const msg = String(err?.message ?? e ?? "");
  /**
   * **«already used» مش جلسة ميتة** (٢٠ ديسمبر ٢٠٢٦): لو تجديدين اشتغلوا بنفس الـrefresh token
   * (تليفون بطيء، أو تجديد تلقائي في الخلفية وتجديد من الفحص في نفس اللحظة)، التاني بياخد
   * `refresh_token_already_used` — والجلسة سليمة، اللي حصل إن التوكن اتحوّل لآخر واحد. قبل كده ده
   * كان بيتقرا رفض ⇒ `forgetStoredSession` وتوجيه لشاشة الدخول، يعني المستخدم بيتطرد على أسوأ شبكة.
   */
  if (/refresh[_ ]token[_ ]already[_ ]used|already used/i.test(msg)) return false;
  if (err?.status === 401 || err?.status === 403) return true;
  return /invalid refresh token|refresh token not found|refresh_token_not_found|invalid claim|user not found|session.*not found/i.test(
    msg,
  );
}

let verifying: Promise<boolean> | null = null;

/**
 * Renew the session quietly, in the background. A lost connection changes nothing: the session on
 * the device keeps opening the app. Only a refusal by the server ends it, because signing in again
 * is the only way forward from that.
 *
 * Answers true when the session was refused and has been cleared.
 */
export function verifySession(force = false): Promise<boolean> {
  if (!isOnline()) return Promise.resolve(false);
  if (verifying) return verifying;
  verifying = (async () => {
    const stored = storedSession();
    if (!stored?.refresh_token) return false;
    // A token that is still good needs no renewal; this runs on every cold start.
    const expiresAt = stored.expires_at ?? 0;
    if (!force && expiresAt * 1000 > Date.now() + 60_000) return false;
    try {
      const result = await withDeadline(supabase.auth.refreshSession(), 8000);
      const error = result?.error ?? null;
      if (error && isSessionRejection(error) && isOnline()) {
        forgetStoredSession();
        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch {
          /* the session is already gone from the device */
        }
        return true;
      }
    } catch (e) {
      if (isSessionRejection(e) && !isNetworkFailure(e) && isOnline()) {
        forgetStoredSession();
        return true;
      }
      /* a connection that failed is not a session that ended */
    }
    return false;
  })().finally(() => {
    verifying = null;
  });
  return verifying;
}
