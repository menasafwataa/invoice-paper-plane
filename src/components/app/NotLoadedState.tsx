import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { t } from "@/lib/i18n";
import { useOnlineNow } from "@/lib/offline-status";

/**
 * What a list says when the device has nothing saved for it and the server could not answer.
 *
 * The list itself comes back empty in that case so the screen can still open, and an empty list
 * printed as «لا توجد فواتير» is a plain lie: the man reads it as "I made no sales". This says
 * the truth and gives one way forward.
 */
export function NotLoadedState({ what, queryKey }: { what: string; queryKey?: string[] }) {
  const qc = useQueryClient();
  const online = useOnlineNow();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await qc.invalidateQueries(queryKey ? { queryKey } : undefined);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      role="status"
      className="my-3 rounded-xl border border-dashed border-warning/60 bg-warning/10 p-4 text-center"
    >
      <WifiOff className="mx-auto mb-1.5 size-5 text-warning" />
      <p className="text-sm font-bold text-warning">
        {t("{what} لسه مش متحمّلة على الموبايل", { what })}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("محتاجة نت مرة واحدة عشان تنزل، وبعد كده بتفتح من غير نت.")}
      </p>
      <Button
        size="sm"
        variant="outline"
        className="mt-2.5 gap-1.5"
        disabled={busy}
        onClick={() => void retry()}
      >
        <RefreshCw className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
        {online ? t("حمّلها دلوقتي") : t("لما الشبكة ترجع")}
      </Button>
      {/* The retry above only asks for this one list again. On a slow link that read times out again,
          so the same line carries the download that walks every list with a long deadline. */}
      <DownloadNowButton />
    </div>
  );
}
