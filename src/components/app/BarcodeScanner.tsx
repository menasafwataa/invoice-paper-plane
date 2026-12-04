import { useEffect, useRef, useState } from "react";
import { Keyboard, ScanLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

/**
 * What the camera said, in words that tell the person what to do next.
 *
 * A refused permission, a phone without a camera and a camera another app is holding all used to read
 * the same, which leaves someone tapping a button that cannot work. Each one now names itself, and
 * every one of them ends the same way: the field can still be typed into.
 */
function cameraFailure(e: unknown): string {
  const name = String((e as { name?: string } | null)?.name ?? "");
  if (name === "NotAllowedError" || name === "SecurityError")
    return t("الكاميرا مرفوضة. اسمح للتطبيق باستخدام الكاميرا من إعدادات الموبايل، أو اكتب الباركود بنفسك.");
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError")
    return t("مفيش كاميرا متاحة على الجهاز ده — اكتب الباركود بنفسك.");
  if (name === "NotReadableError" || name === "TrackStartError")
    return t("الكاميرا مشغولة بتطبيق تاني — اقفله وحاول تاني، أو اكتب الباركود بنفسك.");
  return t("تعذر فتح الكاميرا — تقدر تكتب الباركود بنفسك.");
}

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
      } catch (e) {
        setError(cameraFailure(e));
      }
    })();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [onScan]);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-foreground">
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
            <div className="flex justify-center gap-2">
              <Button onClick={onClose}>
                <Keyboard className="size-4" />
                {t("اكتبه بنفسي")}
              </Button>
              <Button variant="outline" onClick={onClose}>{t("إغلاق")}</Button>
            </div>
          </div>
        ) : (
          <p className="inline-block rounded-full bg-foreground/60 px-4 py-2 text-sm text-primary-foreground">{t("وجّه الكاميرا نحو باركود الصنف")}</p>
        )}
      </div>
    </div>
  );
}
