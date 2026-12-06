import { toast } from "sonner";
import { blobToBase64, isNativeApp, nativeCall } from "@/lib/native-bridge";
import { t } from "@/lib/i18n";

/** Builds a CSV that Excel opens correctly with Arabic text (UTF-8 BOM, quoted cells). */
export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    // guard against spreadsheet formula injection
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}

/**
 * A CSV on its way out of the app.
 *
 * In the app's WebView an <a download> does nothing at all: there is no download listener, so the
 * file is dropped silently and the button reads as dead. The app's own share sheet carries it
 * instead, the same way a PDF goes out, and the browser keeps the plain download.
 */
export async function downloadCsv(
  filename: string,
  rows: Array<Array<string | number | null | undefined>>,
): Promise<"shared" | "downloaded" | "failed"> {
  const name = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  const file = new File([toCsv(rows)], name, { type: "text/csv;charset=utf-8" });

  if (isNativeApp()) {
    try {
      await nativeCall("sharePdf", {
        base64: await blobToBase64(file),
        name,
        mime: "text/csv",
        title: name,
      });
      return "shared";
    } catch {
      toast.error(t("تعذر فتح المشاركة. حاول تاني."));
      return "failed";
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "downloaded";
}
