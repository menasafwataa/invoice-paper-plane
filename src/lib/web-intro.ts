import { isNativeApp } from "@/lib/android-app";

const KEY = "web-intro-seen";

/** صفحات بيفتحها عملاء التاجر أو صفحات خاصة: مفيش شاشة تعريف قبلها. */
export function isIntroExemptPath(path: string): boolean {
  return /^\/(order|privacy|reset-password)(\/|$)/.test(path);
}

export function introSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return true; // مفيش تخزين: ما نوقفش حد في كل زيارة
  }
}

export function markIntroSeen(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* ignore */
  }
}

/** حد مسجّل دخول على الويب أصلاً بيستخدم البرنامج: ما نقفلش عليه الطريق بشاشة. */
export function hasStoredSession(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      if (/^sb-.*-auth-token$/.test(k)) return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function shouldShowWebIntro(env: {
  path: string;
  native: boolean;
  standalone: boolean;
  seen: boolean;
  hasSession: boolean;
}): boolean {
  return !env.native && !env.standalone && !env.seen && !env.hasSession && !isIntroExemptPath(env.path);
}

export function webIntroNow(): boolean {
  if (typeof window === "undefined") return false;
  const standalone =
    (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  return shouldShowWebIntro({
    path: window.location.pathname,
    native: isNativeApp(),
    standalone,
    seen: introSeen(),
    hasSession: hasStoredSession(),
  });
}
