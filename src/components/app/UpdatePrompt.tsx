import { useEffect, useRef, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { Download, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isNativeApp, openExternal } from "@/lib/native-bridge";
import { checkForUpdate, checkWebBuild, dismissUpdate, type UpdateInfo } from "@/lib/update-check";
import { t } from "@/lib/i18n";

/** The first look happens after the first paint: it must never stand between the rep and his invoices. */
const FIRST_LOOK_MS = 3000;
/** An app left open all day still hears about a publish; a phone that just opened does not ask twice. */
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
 * "There is a newer copy" — said differently in the two ways the app arrives.
 *
 * In the browser the newer copy is already live on the site and there is nothing to install, so this
 * is a thin bar, not a dialog, and it usually needs no tap at all: the page reloads itself the moment
 * he leaves it (switching to WhatsApp, locking the phone) while he is on a list screen. He comes back
 * to the new build and never saw anything happen. If he stays on a screen where he is typing, the bar
 * waits instead — a reload there would throw away his invoice, which is the one thing this app may
 * never do — and it applies itself the next time he leaves the app from a list screen.
 *
 * In the APK a newer copy is a file that has to be installed, so it is the dialog it has always been:
 * it waits for him and opens the download page, because Android cannot install it without him.
 *
 * Either way "لاحقاً" is remembered for this session only (sessionStorage), so the next launch asks
 * again: a phone that is a version behind should keep hearing it until it updates.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const shown = useRef<string | null>(null);
  const open = useRef<UpdateInfo | null>(null);
  open.current = update;
  const { pathname } = useLocation();
  const here = useRef(pathname);
  here.current = pathname;

  useEffect(() => {
    let alive = true;
    const look = async () => {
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
  }, []);

  // The zero-tap path: he is not looking at the page, and there is nothing on it to lose.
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

  const install = () => {
    openExternal(update.url);
    dismissUpdate(update.build);
    setUpdate(null);
  };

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
          {t(
            "نزلت نسخة أحدث من البرنامج. نزّلها وثبتها فوق النسخة الحالية — بياناتك هتفضل زي ما هي.",
          )}
        </DialogDescription>

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={install}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground active:opacity-90"
          >
            <Download className="size-5" />
            {t("نزّل التحديث")}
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
