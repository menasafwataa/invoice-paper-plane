import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Download, Settings, Store, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isNativeApp, openExternal, updateNative } from "@/lib/native-bridge";
import {
  checkForUpdate,
  checkWebBuild,
  clearInstallStarted,
  dismissUpdate,
  installRefusal,
  installVerdict,
  noteInstallStarted,
  unfinishedInstall,
  type UpdateInfo,
} from "@/lib/update-check";
import { storeCopyOf } from "@/lib/store-channel";
import { t } from "@/lib/i18n";

/** The first look happens after the first paint: it must never stand between the rep and his invoices. */
const FIRST_LOOK_MS = 3000;
/** An app left open all day still hears about a publish; a phone that just opened does not ask twice. */
const LOOK_AGAIN_MS = 15 * 60 * 1000;

/** Where a copy that came from a store can be updated from, when the store app is not installed. */
const STORE_LINKS: Record<string, string> = {
  amazon: "https://www.amazon.com/gp/mas/dl/android?p=com.almandoub.app",
  play: "https://play.google.com/store/apps/details?id=com.almandoub.app",
};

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
 * "There is a newer copy" — and the one thing that puts it on the phone.
 *
 * The two ways the app arrives need two different updates, and this screen knows which one it is in:
 *
 *   - the APK downloads the new build and hands it to Android's installer, which installs it over the
 *     old copy with the data kept. Android shows its own confirm sheet; nothing here can skip that,
 *     and nothing here pretends to. This is the dialog it has always been: it waits for him.
 *   - the browser has nothing to install: the newer copy is already live on the site, so this is a
 *     thin bar and usually needs no tap at all. The page reloads itself the moment he leaves it
 *     (switching to WhatsApp, locking the phone) while he is on a list screen, and he comes back to
 *     the new build without having seen anything happen. If he stays on a screen where he is typing,
 *     the bar waits — a reload there would throw away his invoice — and it applies itself the next
 *     time he leaves the app from a list screen.
 *   - a copy that came from the Amazon Appstore or from Play is updated by that store: it cannot take
 *     an APK signed for the download page, and the download page is always a build or two ahead of
 *     what the store has published, so asking there every launch would nag every merchant forever
 *     about an update the store does not have yet. Those copies are not asked at all.
 *
 * There is one update Android will not take at all: a build signed with a different key from the copy
 * on the phone. Every copy out there today was signed with one key, and a release signed with another
 * cannot be installed over it — not by any app, not with any permission. That case gets its own screen,
 * once, with the two things that actually fix it (a backup, then one uninstall and a fresh install),
 * and it is only shown when the plugin has read both certificates and they really differ.
 *
 * An install that simply did not happen is a different thing and gets a different screen: no reason
 * named, no uninstall, no backup lecture. Android tells the app nothing about what went wrong when the
 * file goes through its own installer, so that screen asks for the message Android showed and offers
 * the update again. Telling a man with live invoices to delete his app on a guess would be the worst
 * thing this screen could do.
 *
 * "لاحقاً" is remembered for this session only (sessionStorage), so the next launch asks again: a
 * phone that is a version behind should keep hearing it until it updates.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  // نسخة المتجر بتبقى معروفة من وقت البناء، فزرار التحديث بيفتح المتجر من غير ما يعتمد على كشف
  // مصدر التثبيت (اللي ممكن يفشل، وساعتها كان بيرجع لتنزيل APK — وده مش متاح في نسخة أمازون).
  const [store, setStore] = useState<string>(() => storeCopyOf(undefined));
  const [needsPermission, setNeedsPermission] = useState(false);
  /** An update this phone will not take as it is, and why. */
  const [blocked, setBlocked] = useState<"signature" | "notinstalled" | null>(null);
  /** The link has been sent to the browser; the next thing he does is uninstall, then install the file. */
  const [downloaded, setDownloaded] = useState(false);
  const shown = useRef<string | null>(null);
  const open = useRef<UpdateInfo | null>(null);
  open.current = update;
  const storeCopy = useRef<boolean | null>(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const here = useRef(pathname);
  here.current = pathname;

  /** Asked once: a copy that came from a store is that store's to update, not the download page's. */
  const fromStore = useCallback(async () => {
    if (storeCopy.current === null) {
      try {
        const answer = await updateNative<{ source?: string }>("installerSource");
        storeCopy.current = storeCopyOf(answer?.source) !== "";
      } catch {
        storeCopy.current = false;
      }
    }
    return storeCopy.current;
  }, []);

  useEffect(() => {
    let alive = true;
    const look = async () => {
      if (isNativeApp() && (await fromStore())) return;
      // النسخة المركّبة: أي إصدار على صفحة التنزيل أقدم منها مش تحديث، ومش بنعرض زرار تنزيله.
      const installed = isNativeApp()
        ? await updateNative<{ versionCode?: number }>("appVersion").then((v) => (typeof v?.versionCode === "number" ? v.versionCode : null)).catch(() => null)
        : null;
      const found = await (isNativeApp() ? checkForUpdate(installed) : checkWebBuild());
      if (!alive || !found || shown.current === found.build) return;
      shown.current = found.build;
      setUpdate(found);
    };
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
      clearInterval(again);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fromStore]);

  // The zero-tap path, in the browser only: he is not looking at the page, and there is nothing on it
  // to lose. An installed APK cannot reload itself into a new build; it needs the installer.
  useEffect(() => {
    if (!update || update.channel !== "web") return;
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

  // An install replaces the app, and Android kills the process running this screen with it. So the
  // screen still being here after a download was handed over means the install did not happen: the
  // sheet was cancelled, or Android refused the file. That is said once, here, rather than the same
  // tap being offered again for an update that cannot go in.
  useEffect(() => {
    let alive = true;
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      const attempt = unfinishedInstall();
      if (!attempt) return;
      void Promise.all([
        updateNative<{ lastUpdateTime?: number }>("installedAt").catch(() => null),
        updateNative<{ status?: string }>("installStatus").catch(() => null),
      ]).then(([now, report]) => {
        if (!alive) return;
        const verdict = installVerdict(attempt, report, now);
        // Unreadable is not a reason to tell him anything: silence, and the update is offered again
        // the next time the app looks.
        if (verdict === "unknown") return;
        clearInstallStarted();
        if (verdict === "signature") {
          setDownloaded(false);
          setBlocked("signature");
        } else if (verdict === "notinstalled") {
          setBlocked("notinstalled");
        }
      });
    };
    document.addEventListener("visibilitychange", resume);
    resume();
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);

  // Where this copy came from decides what the button does, so it is asked before the button is drawn.
  useEffect(() => {
    if (!update || update.channel !== "app") return;
    let alive = true;
    void updateNative<{ source?: string }>("installerSource")
      .then((answer) => {
        if (alive) setStore(storeCopyOf(answer?.source));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [update]);

  if (!update) return null;

  const later = () => {
    dismissUpdate(update.build);
    setBlocked(null);
    setDownloaded(false);
    setUpdate(null);
  };

  /** The download goes to the browser: a file the installer can read, and one he can find again. */
  const download = () => {
    openExternal(update.url);
    setDownloaded(true);
  };

  const openAppSettings = () => {
    void updateNative("openAppSettings").catch(() => undefined);
  };

  /** The one thing that makes the reinstall cost nothing: a copy of his data on the phone or in Drive. */
  const toBackup = () => {
    dismissUpdate(update.build);
    setBlocked(null);
    setDownloaded(false);
    setUpdate(null);
    void navigate({ to: "/backup" });
  };

  if (update.channel === "web") {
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

  const allowInstall = () => {
    setNeedsPermission(false);
    void updateNative("openInstallSettings").catch(() => undefined);
  };

  const install = async () => {
    setBusy(true);
    setNeedsPermission(false);
    // Read before the hand-off: this is the copy Android has now, and the one fact that will say
    // afterwards whether it was replaced.
    const before = await updateNative<{ lastUpdateTime?: number }>("installedAt").catch(() => null);
    try {
      const answer = await updateNative<{
        started?: boolean;
        needsPermission?: boolean;
        signingMismatch?: boolean;
      }>("installApk", {
        url: update.url,
      });
      if (answer?.needsPermission) {
        setNeedsPermission(true);
        return;
      }
      if (installRefusal(answer)) {
        setBlocked("signature");
        return;
      }
      // The installer has the file. Nothing is dismissed here: if this screen is still on the phone
      // afterwards and the installed copy has not changed, the install did not happen.
      if (typeof before?.lastUpdateTime === "number") {
        noteInstallStarted(update.build, before.lastUpdateTime);
      }
    } catch {
      // The installer could not be reached: the download page still works, so he is not left stuck.
      openExternal(update.url);
      dismissUpdate(update.build);
      setUpdate(null);
    } finally {
      setBusy(false);
    }
  };

  const openStore = () => {
    void updateNative("openStorePage", { store }).catch(() => {
      const link = STORE_LINKS[store];
      if (link) openExternal(link);
    });
    dismissUpdate(update.build);
    setUpdate(null);
  };

  const atStore = store === "amazon" || store === "play";
  const storeName = store === "play" ? t("جوجل بلاي") : t("متجر أمازون");
  const body = atStore
    ? t(
        "نزلت نسخة أحدث من البرنامج. النسخة اللي على الموبايل جاية من {store}، والتحديث بييجي من المتجر نفسه.",
        {
          store: storeName,
        },
      )
    : t(
        "نزلت نسخة أحدث من البرنامج. اضغط تحديث، البرنامج هينزّل النسخة الجديدة ويثبتها فوق القديمة — بياناتك هتفضل زي ما هي.",
      );
  const primary = needsPermission ? allowInstall : atStore ? openStore : () => void install();
  const primaryLabel = needsPermission
    ? t("اسمح بالتثبيت")
    : busy
      ? t("بيتنزل…")
      : atStore
        ? t("افتح المتجر")
        : t("حدّث دلوقتي");

  if (blocked) {
    const signature = blocked === "signature";
    return (
      <Dialog open>
        <DialogContent
          dir="rtl"
          onInteractOutside={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="w-[calc(100%-2rem)] max-w-[23.5rem] gap-4 rounded-2xl border-0 p-5 shadow-xl [&>button]:hidden"
        >
          <div className="flex items-start justify-between gap-2">
            <DialogTitle className="pt-1 text-start text-lg font-extrabold leading-7">
              {signature ? t("التحديث محتاج تثبيت من جديد") : t("التحديث ما اتركبش")}
            </DialogTitle>
            <button
              type="button"
              onClick={later}
              aria-label={t("لاحقاً")}
              className="-me-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-muted"
            >
              <X className="size-5" />
            </button>
          </div>

          <DialogDescription className="text-start text-[15px] leading-7 text-muted-foreground text-pretty">
            {signature
              ? t(
                  "النسخة الجديدة معمولة بمفتاح توقيع مختلف عن النسخة اللي على الموبايل، وأندرويد بيرفض يثبتها فوقها. الحل مرة واحدة بس: نزّل النسخة، احذف المندوب، وبعدين ثبّت النسخة الجديدة من ملف التنزيل.",
                )
              : t(
                  "النسخة اتنزلت، بس أندرويد ما كمّلش التثبيت. مفيش حاجة اتمسحت، وبياناتك زي ما هي. جرّب تحديث تاني، ولو وقف تاني، شوف الرسالة اللي أندرويد بيعرضها وقولها لنا.",
                )}
          </DialogDescription>

          {signature && (
            <div className="rounded-xl bg-warning px-3 py-2 text-start text-[13px] font-semibold leading-6 text-warning-foreground">
              {downloaded
                ? t(
                    "النسخة اتنزلت. افتح إعدادات التطبيق واحذف المندوب، وبعدها افتح ملف النسخة من التنزيلات وثبّته.",
                  )
                : t(
                    "الحذف بيمسح بيانات المندوب من الموبايل. قبل ما تحذف، اعمل نسخة احتياطية، وبعد التثبيت ارجع لنفس الشاشة واسترجعها.",
                  )}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            {!signature ? (
              <button
                type="button"
                onClick={() => void install()}
                disabled={busy}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground active:opacity-90 disabled:opacity-70"
              >
                <Download className="size-5" />
                {busy ? t("بيتنزل…") : t("جرّب تحديث تاني")}
              </button>
            ) : downloaded ? (
              <button
                type="button"
                onClick={openAppSettings}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground active:opacity-90"
              >
                <Settings className="size-5" />
                {t("افتح إعدادات التطبيق")}
              </button>
            ) : (
              <button
                type="button"
                onClick={download}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground active:opacity-90"
              >
                <Download className="size-5" />
                {t("نزّل النسخة الجديدة")}
              </button>
            )}
            {signature && (
              <button
                type="button"
                onClick={toBackup}
                className="h-12 w-full rounded-xl border border-border bg-background text-base font-semibold text-foreground active:bg-muted"
              >
                {t("النسخ الاحتياطي")}
              </button>
            )}
            <button
              type="button"
              onClick={later}
              className="h-12 w-full rounded-xl border border-border bg-background text-base font-semibold text-foreground active:bg-muted"
            >
              {t("لاحقاً")}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open>
      <DialogContent
        dir="rtl"
        // The two buttons are the only way out. A tap on the page behind, a lost focus or the back
        // key must not take this away from him.
        onInteractOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="w-[calc(100%-2rem)] max-w-[23.5rem] gap-4 rounded-2xl border-0 p-5 shadow-xl [&>button]:hidden"
      >
        <div className="flex items-start justify-between gap-2">
          <DialogTitle className="pt-1 text-start text-lg font-extrabold leading-7">
            {t("فيه تحديث جديد")}
          </DialogTitle>
          <button
            type="button"
            onClick={later}
            aria-label={t("لاحقاً")}
            className="-me-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-muted"
          >
            <X className="size-5" />
          </button>
        </div>

        <DialogDescription className="text-start text-[15px] leading-7 text-muted-foreground text-pretty">
          {body}
        </DialogDescription>

        {needsPermission && (
          <div className="rounded-xl bg-warning px-3 py-2 text-start text-[13px] font-semibold leading-6 text-warning-foreground">
            {t(
              "أول مرة بس: أندرويد بيطلب إنك تسمح للمندوب بتثبيت التطبيقات. اضغط «اسمح بالتثبيت»، وبعدها ارجع واضغط تحديث.",
            )}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={primary}
            disabled={busy}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground active:opacity-90 disabled:opacity-70"
          >
            {atStore ? <Store className="size-5" /> : <Download className="size-5" />}
            {primaryLabel}
          </button>
          <button
            type="button"
            onClick={later}
            className="h-12 w-full rounded-xl border border-border bg-background text-base font-semibold text-foreground active:bg-muted"
          >
            {t("لاحقاً")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
