import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Store, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isNativeApp, openExternal, updateNative } from "@/lib/native-bridge";
import { checkForUpdate, checkWebBuild, dismissUpdate, type UpdateInfo } from "@/lib/update-check";
import { t } from "@/lib/i18n";

/** The first look happens after the first paint: it must never stand between the rep and his invoices. */
const FIRST_LOOK_MS = 3000;
/** An app left open all day still hears about a publish; a phone that just opened does not ask twice. */
const LOOK_AGAIN_MS = 15 * 60 * 1000;

const STORE_LINKS: Record<string, string> = {
  amazon: "https://www.amazon.com/gp/mas/dl/android?p=com.almandoub.app",
  play: "https://play.google.com/store/apps/details?id=com.almandoub.app",
};

/**
 * "There is a newer copy" — and one tap that puts it on the phone.
 *
 * The two ways the app arrives need two different updates, and this screen knows which one it is in:
 *
 *   - the APK downloads the new build and hands it to Android's installer, which installs it over the
 *     old copy with the data kept. Android shows its own confirm sheet; nothing here can skip that,
 *     and nothing here pretends to.
 *   - the browser has nothing to install: the newer copy is already live, and a reload is the update.
 *   - a copy that came from the Amazon Appstore or from Play is updated by that store: it cannot take
 *     an APK signed for the download page, and the download page is always a build or two ahead of
 *     what the store has published, so asking there every launch would nag every merchant forever
 *     about an update the store does not have yet. Those copies are not asked at all.
 *
 * This screen used to be a dialog that closed itself: it lost focus, or he touched the page behind it,
 * and it was gone before his finger reached the button. Nothing here closes on its own. No timer, no
 * outside tap, no Escape: it stays in front of the app until he taps the button or "لاحقاً".
 *
 * "لاحقاً" is remembered for this session only (sessionStorage): the next launch asks again, because a
 * phone that is a version behind should keep hearing it until it updates.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [store, setStore] = useState("");
  const [needsPermission, setNeedsPermission] = useState(false);
  const shown = useRef<string | null>(null);
  const fromStore = useRef<boolean | null>(null);
  const open = useRef<UpdateInfo | null>(null);
  open.current = update;

  /** Asked once: a copy that came from a store is that store's to update, not the download page's. */
  const storeCopy = useCallback(async () => {
    if (fromStore.current === null) {
      try {
        const answer = await updateNative<{ source?: string }>("installerSource");
        fromStore.current = answer?.source === "amazon" || answer?.source === "play";
      } catch {
        fromStore.current = false;
      }
    }
    return fromStore.current;
  }, []);

  const look = useCallback(async () => {
    if (isNativeApp() && (await storeCopy())) return;
    const found = isNativeApp() ? await checkForUpdate() : await checkWebBuild();
    if (!found || shown.current === found.build) return;
    shown.current = found.build;
    setUpdate(found);
  }, []);

  useEffect(() => {
    let alive = true;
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
  }, [look, storeCopy]);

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

  const allowInstall = () => {
    setNeedsPermission(false);
    void updateNative("openInstallSettings").catch(() => undefined);
  };

  const install = async () => {
    if (update.channel === "web") {
      dismissUpdate(update.build);
      window.location.reload();
      return;
    }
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
    : update.channel === "web"
      ? t(
          "نزلت نسخة أحدث من البرنامج. اضغط تحديث والشاشة هتفتح على النسخة الجديدة — بياناتك زي ما هي.",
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
