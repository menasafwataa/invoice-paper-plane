import { useEffect, useRef, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { checkWebBuild, dismissUpdate, type UpdateInfo } from "@/lib/update-check";
import { checkGithubUpdate, dismissGithubUpdate, type GithubUpdate } from "@/lib/github-release";
import { openExternal } from "@/lib/native-bridge";
import { t } from "@/lib/i18n";

/** The first look happens after the first paint: it must never stand between the rep and his invoices. */
const FIRST_LOOK_MS = 3000;
/** A page left open all day still hears about a publish; one that just opened does not ask twice. */
const LOOK_AGAIN_MS = 15 * 60 * 1000;

/**
 * Screens a reload cannot cost him anything on: lists and reports, where nothing is half-typed.
 *
 * This is an allow list on purpose. A screen that is not named here keeps the notice and waits for
 * him, because the one thing this app may never do is throw away an invoice he was typing.
 */
const SAFE_SCREENS = [
  "/",
  "/invoices",
  "/parties",
  "/products",
  "/orders",
  "/reports",
  "/notifications",
  "/activity",
  "/profits",
  "/inventory",
  "/visits",
  "/expenses",
  "/accounts",
  "/price-lists",
  "/quotations",
  "/pricing",
  "/warehouses",
  "/custody",
  "/install-stats",
  "/about",
  "/item-search",
  "/profit-rank",
  "/product-movement",
  "/uncosted",
  "/activation-requests",
];

/** Nothing to lose: a list screen, nothing open on top of it. */
export function safeToReload(
  pathname: string,
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): boolean {
  if (doc?.querySelector('[role="dialog"][data-state="open"]')) return false;
  return SAFE_SCREENS.some((screen) =>
    screen === "/" ? pathname === "/" : pathname === screen || pathname.startsWith(`${screen}/`),
  );
}

/**
 * «نزلت نسخة أحدث» — للنسخة اللي بتتفتح في المتصفح بس.
 *
 * **التليفون بيتحدّث من متجر أمازون، وبس.** ده قرار مينا المسجّل: المتجر هو القناة الرسمية للتحميل
 * والتحديث، والنسخة اللي جاية من متجر بيتولّاها المتجر. عشان كده الشاشة دي مبقتش بتعرض أي تنبيه
 * للنسخة المركّبة، ومفيش زرار بينزّل ملف APK من عندنا: الفحص القديم كان بيقرا GitHub releases
 * ويودّي المستخدم ينزّل نسخة من بره المتجر — وده بالظبط اللي القرار بيمنعه. النسخة الجانبية
 * (تست) بتفضل صامتة برضه.
 *
 * اللي فاضل هو نسخة المتصفح: مفيش ملف يتثبت، الصفحة نفسها هي البرنامج، فأي نشر جديد بيغيّر اسم
 * الملف اللي بيشغّل الصفحة. الشريط ده بيقوله، والصفحة بتعمل reload لوحدها أول ما يسيب شاشة قايمة
 * (مش شاشة بيكتب فيها) — عشان ما يضيّعش فاتورة نصها مكتوب.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  /**
   * **النسخة العادية بتحدّث نفسها من GitHub** (٢٠ ديسمبر ٢٠٢٦). نسخة المتجر ما بتسألش أصلًا
   * (`asksGithub` جوّه `checkGithubUpdate`)، فالشريط ده مش بيظهر فيها.
   */
  const [apk, setApk] = useState<GithubUpdate | null>(null);
  const shown = useRef<string | null>(null);
  const open = useRef<UpdateInfo | null>(null);
  open.current = update;
  const { pathname } = useLocation();
  const here = useRef(pathname);
  here.current = pathname;

  useEffect(() => {
    let alive = true;
    const look = async () => {
      const found = await checkWebBuild();
      if (!alive || !found || shown.current === found.build) return;
      shown.current = found.build;
      setUpdate(found);
    };
    const lookApk = async () => {
      const found = await checkGithubUpdate().catch(() => null);
      if (alive && found) setApk(found);
    };
    const firstApk = setTimeout(() => {
      if (alive) void lookApk();
    }, FIRST_LOOK_MS);
    const first = setTimeout(() => {
      if (alive) void look().catch(() => undefined);
    }, FIRST_LOOK_MS);
    const again = setInterval(() => {
      if (alive && !open.current) void look().catch(() => undefined);
    }, LOOK_AGAIN_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && alive && !open.current)
        void look().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(first);
      clearTimeout(firstApk);
      clearInterval(again);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // The zero-tap path: he is not looking at the page, and there is nothing on it to lose.
  useEffect(() => {
    if (!update) return;
    const apply = () => {
      if (!document.hidden) return;
      if (!safeToReload(here.current)) return;
      dismissUpdate(update.build);
      window.location.reload();
    };
    // Already away when the newer build was noticed: apply it now, not at the next hide.
    apply();
    document.addEventListener("visibilitychange", apply);
    return () => document.removeEventListener("visibilitychange", apply);
  }, [update]);

  if (apk) {
    return (
      <div
        role="status"
        className="mb-1 flex flex-wrap items-center justify-center gap-2 rounded-md bg-warning/15 px-3 py-1.5 text-center text-xs font-semibold text-warning-deep"
      >
        <span>{t("نزلت نسخة أحدث من البرنامج — دوس تحديث")}</span>
        <button
          type="button"
          className="rounded-md bg-warning-fill px-2 py-1 text-[11px] font-bold text-warning-foreground"
          onClick={() => openExternal(apk.url)}
        >
          {t("تحديث")}
        </button>
        <button
          type="button"
          className="rounded-md border border-warning/60 px-2 py-1 text-[11px] font-bold"
          onClick={() => {
            dismissGithubUpdate(apk.versionCode);
            setApk(null);
          }}
        >
          {t("بعدين")}
        </button>
      </div>
    );
  }

  if (!update) return null;

  // No button on purpose: the page updates itself. This line is only here for the case where the
  // reload has to wait for him, and it says so rather than asking him for anything.
  return (
    <div
      role="status"
      className="mb-1 rounded-md bg-info/10 px-3 py-1.5 text-center text-xs font-semibold text-info"
    >
      {t("نزلت نسخة أحدث من البرنامج — هتتطبق لوحدها أول ما تسيب الشاشة")}
    </div>
  );
}
