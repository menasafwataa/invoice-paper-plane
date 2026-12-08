import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { Download, Store, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isNativeApp, openExternal, updateNative } from "@/lib/native-bridge";
import { checkForUpdate, checkWebBuild, dismissUpdate, type UpdateInfo } from "@/lib/update-check";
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
 * "لاحقاً" is remembered for this session only (sessionStorage), so the next launch asks again: a
 * phone that is a version behind should keep hearing it until it updates.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [store, setStore] = useState("");
  const [needsPermission, setNeedsPermission] = useState(false);
  const shown = useRef<string | null>(null);
  const open = useRef<UpdateInfo | null>(null);
  open.current = update;
  const storeCopy = useRef<boolean | null>(null);
  const { pathname } = useLocation();
  const here = useRef(pathname);
  here.current = pathname;

  /** Asked once: a copy that came from a store is that store's to update, not the download page's. */
  const fromStore = useCallback(async () => {
    if (storeCopy.current === null) {
      try {
        const answer = await updateNative<{ source?: string }>("installerSource");
        storeCopy.current = answer?.source === "amazon" || answer?.source === "play";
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
      const found = await (isNativeApp() ? checkForUpdate() : checkWebBuild());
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

  // Where this copy came from decides what the button does, so it is asked before the button is drawn.
  useEffect(() => {
    if (!update || update.channel !== "app") return;
    let alive = true;
    void updateNative<{ source?: string }>("installerSource")
      .then((answer) => {
        if (alive && answer?.source) setStore(answer.source);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [update]);

  if (!update) return null;

  const later = () => {
    dismissUpdate(update.build);
    setUpdate(null);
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
    try {
      const answer = await updateNative<{ started?: boolean; needsPermission?: boolean }>(
        "installApk",
        {
          url: update.url,
        },
      );
      if (answer?.needsPermission) {
        setNeedsPermission(true);
        return;
      }
      dismissUpdate(update.build);
      setUpdate(null);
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
