import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { printViaBluetooth } from "@/lib/bluetooth-print";
import { getPaper, getPrintRoute, mmToPx, printableWidthMm } from "@/lib/print-settings";
import { openRawbt, rawbtImageLink, rawbtLink, rawbtSupported } from "@/lib/rawbt";
import { printHtml, renderDocCanvas } from "@/lib/share";
import { ThermalPrintError, bleSupported, escPosRaster, failureText, headDots, pickPrinter, printCanvasToSaved, savedPrinter } from "@/lib/thermal-ble";

/** The technical half of a failure, shown small under the sentence so a screenshot carries the cause. */
function detailOf(error: unknown): string {
  if (error instanceof ThermalPrintError) return error.detail;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "";
}

/**
 * A document too long for one RawBT job, printed as several: every page its own raster and its own
 * job. RawBT hands control back after each job, so the next page waits for a tap (a link can only be
 * opened from a tap), with the count on the button. Short documents (one page) go through printDoc.
 */
export async function printDocPages(pages: string[], opts?: { text?: string }): Promise<void> {
  if (pages.length <= 1) return printDoc(pages[0] ?? "", opts);
  const paper = getPaper();
  if (paper === "a4") {
    printHtml(pages.join(""));
    return;
  }
  const thermal = paper === "thermal58" ? "thermal58" : "thermal80";
  const widthMm = thermal === "thermal58" ? 58 : 80;
  const total = pages.length;

  const rawbtPage = async (i: number): Promise<void> => {
    try {
      const canvas = await renderDocCanvas(pages[i]!, headDots(widthMm), mmToPx(printableWidthMm(thermal)));
      let link = rawbtLink(escPosRaster(canvas));
      if (!link.ok) link = rawbtImageLink(canvas.toDataURL("image/jpeg", 0.8));
      if (!link.ok) {
        toast.error(t("الورقة طويلة على رابط RawBT. استخدم «مشاركة PDF»."));
        return;
      }
      openRawbt(link.url);
      if (i + 1 < total) {
        toast(t("اتطبعت صفحة {a} من {b}", { a: i + 1, b: total }), {
          duration: Infinity,
          action: { label: t("اطبع صفحة {a} من {b}", { a: i + 2, b: total }), onClick: () => void rawbtPage(i + 1) },
        });
      } else {
        toast.success(t("خلصت كل الصفحات"));
      }
    } catch (error) {
      toast.error(failureText(error), { description: detailOf(error) || undefined, duration: 15000 });
    }
  };

  if (rawbtSupported() && getPrintRoute() === "rawbt") {
    await rawbtPage(0);
    return;
  }
  if (!bleSupported()) {
    if (rawbtSupported()) await rawbtPage(0);
    else printHtml(pages.join(""));
    return;
  }
  try {
    let printer = savedPrinter();
    if (!printer) printer = await pickPrinter(widthMm);
    for (const page of pages) {
      const canvas = await renderDocCanvas(page, headDots(printer.widthMm), mmToPx(printableWidthMm(thermal)));
      try {
        await printCanvasToSaved(canvas, printer);
      } catch (error) {
        if (error instanceof ThermalPrintError && error.kind === "not-saved") {
          printer = await pickPrinter(printer.widthMm);
          await printCanvasToSaved(canvas, printer);
        } else {
          throw error;
        }
      }
    }
    toast.success(t("اتبعتت للطابعة"));
  } catch (error) {
    const detail = detailOf(error);
    console.warn("[print]", detail);
    toast.error(failureText(error), { duration: 15000, description: detail || undefined });
  }
}

/**
 * One way out to paper, for every printed document: the receipt, the report, the statement.
 *
 * A4 goes to the system print dialog, because that is a real office printer. Thermal paper never
 * goes through a dialog: the document is drawn at 72mm and captured at the print head's own dot
 * count, then handed straight to RawBT or sent over Bluetooth. That is the only way the page keeps
 * its width, because a PDF handed to a print service gets re-fitted to A4 and comes out tiny.
 */
export async function printDoc(inner: string, opts?: { text?: string }): Promise<void> {
  const paper = getPaper();
  if (paper === "a4") {
    printHtml(inner);
    return;
  }
  // The installed Android app has its own paired-printer route; it returns false in a browser.
  if (opts?.text && (await printViaBluetooth(opts.text))) return;
  const thermal = paper === "thermal58" ? "thermal58" : "thermal80";
  const widthMm = thermal === "thermal58" ? 58 : 80;

  const toRawbt = async () => {
    try {
      const canvas = await renderDocCanvas(inner, headDots(widthMm), mmToPx(printableWidthMm(thermal)));
      let link = rawbtLink(escPosRaster(canvas));
      if (!link.ok) link = rawbtImageLink(canvas.toDataURL("image/jpeg", 0.8));
      if (!link.ok) {
        toast.error(t("الورقة طويلة على رابط RawBT. استخدم «مشاركة PDF»."));
        return;
      }
      openRawbt(link.url);
    } catch (error) {
      toast.error(failureText(error), { description: detailOf(error) || undefined, duration: 15000 });
    }
  };

  if (rawbtSupported() && getPrintRoute() === "rawbt") {
    await toRawbt();
    return;
  }
  if (!bleSupported()) {
    if (rawbtSupported()) await toRawbt();
    else printHtml(inner);
    return;
  }

  try {
    let printer = savedPrinter();
    if (!printer) printer = await pickPrinter(widthMm);
    const canvas = await renderDocCanvas(inner, headDots(printer.widthMm), mmToPx(printableWidthMm(thermal)));
    try {
      await printCanvasToSaved(canvas, printer);
    } catch (error) {
      if (error instanceof ThermalPrintError && error.kind === "not-saved") {
        printer = await pickPrinter(printer.widthMm);
        await printCanvasToSaved(canvas, printer);
      } else {
        throw error;
      }
    }
    toast.success(t("اتبعتت للطابعة"));
  } catch (error) {
    const detail = detailOf(error);
    console.warn("[print]", detail);
    toast.error(failureText(error), {
      duration: 15000,
      description: detail || undefined,
      action: rawbtSupported() ? { label: t("جرّب RawBT"), onClick: () => void toRawbt() } : undefined,
    });
  }
}
