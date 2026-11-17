import { useEffect, useRef, useState } from "react";
import { ScanLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

/** Full-screen camera barcode scanner. Calls onScan once with the first code read. */
export function BarcodeScanner({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    let controls: { stop: () => void } | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        if (cancelled || !videoRef.current) return;
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } } },
          videoRef.current,
          (result) => {
            if (result && !doneRef.current) {
              doneRef.current = true;
              controls?.stop();
              onScan(result.getText());
            }
          },
        );
        if (cancelled) controls.stop();
      } catch {
        setError(t("تعذر فتح الكاميرا. اسمح للمتصفح باستخدام الكاميرا ثم حاول مرة أخرى."));
      }
    })();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [onScan]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-foreground">
      <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <div className="h-40 w-72 rounded-2xl border-4 border-primary-foreground/80" />
      </div>
      <button type="button" aria-label={t("إغلاق")} onClick={onClose} className="absolute top-4 start-4 grid size-11 place-items-center rounded-full bg-foreground/60 text-primary-foreground">
        <X className="size-6" />
      </button>
      <div className="absolute inset-x-0 bottom-8 px-6 text-center">
        {error ? (
          <div className="space-y-3 rounded-xl bg-card p-4 text-card-foreground">
            <ScanLine className="mx-auto size-8 text-muted-foreground" />
            <p className="text-sm">{error}</p>
            <Button variant="outline" onClick={onClose}>{t("إغلاق")}</Button>
          </div>
        ) : (
          <p className="inline-block rounded-full bg-foreground/60 px-4 py-2 text-sm text-primary-foreground">{t("وجّه الكاميرا نحو باركود الصنف")}</p>
        )}
      </div>
    </div>
  );
}
