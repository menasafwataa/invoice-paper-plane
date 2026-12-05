import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { getPaper, getPrintRoute, mmToPx, printableWidthMm } from "@/lib/print-settings";
import { openRawbt, rawbtImageLink, rawbtLink, rawbtSupported } from "@/lib/rawbt";
import { printHtml, renderDocCanvas } from "@/lib/share";
import { printerMessage, printerNativeSupported, savedPrinterConfig, sendToPrinter, type SavedPrinter } from "@/lib/receipt-printer";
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

  // The printer he picked in settings: every page straight to it, no dialog in between.
  const nativePrinter = printerNativeSupported() ? savedPrinterConfig() : null;
  if (nativePrinter) {
    try {
      const pagePaper = nativePrinter.widthMm === 58 ? "thermal58" : "thermal80";
      for (const page of pages) {
        const canvas = await renderDocCanvas(page, headDots(nativePrinter.widthMm), mmToPx(printableWidthMm(pagePaper)));
        await sendToPrinter(nativePrinter, escPosRaster(canvas));
      }
      toast.success(t("اتبعتت للطابعة"));
      return;
    } catch (error) {
      console.warn("[print]", detailOf(error));
      toast.error(printerMessage(error), { duration: 12000 });
    }
  }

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

  // The printer he picked in settings, printed straight from the phone: Bluetooth SPP, the shop's
  // network printer, or USB. A failure says why and still leaves him a way to the paper.
  const nativePrinter = printerNativeSupported() ? savedPrinterConfig() : null;
  if (nativePrinter) {
    // Drawing the receipt at printer resolution takes a moment, and a tap that says nothing for two
    // seconds reads as broken. The toast appears at once and then becomes the result.
    const waiting = toast.loading(t("بيجهز الإيصال ويبعته للطابعة…"));
    try {
      const pagePaper = nativePrinter.widthMm === 58 ? "thermal58" : "thermal80";
      const canvas = await renderDocCanvas(inner, headDots(nativePrinter.widthMm), mmToPx(printableWidthMm(pagePaper)));
      await sendToPrinter(nativePrinter, escPosRaster(canvas));
      toast.success(t("اتبعتت للطابعة"), { id: waiting });
      return;
    } catch (error) {
      console.warn("[print]", detailOf(error));
      toast.error(printerMessage(error), {
        id: waiting,
        duration: 12000,
        action: rawbtSupported() ? { label: t("جرّب RawBT"), onClick: () => void toRawbt() } : undefined,
      });
    }
  }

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

/**
 * A short test page for the printer screen: if this paper comes out, the printer, the cable or the
 * Wi-Fi and the width are all right, and he can go back to printing invoices.
 */
export async function printTestReceipt(printer: SavedPrinter): Promise<void> {
  const paper = printer.widthMm === 58 ? "thermal58" : "thermal80";
  const now = new Date();
  const stamp = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const where = printer.kind === "bt" ? "بلوتوث" : printer.kind === "lan" ? "شبكة" : "USB";
  const html = `<div class="doc" style="font-family:inherit">
    <div class="head"><h2>المندوب</h2></div>
    <p><b>طباعة تجريبية</b></p>
    <p>${t("الطابعة")}: ${printer.name || where} (${where})</p>
    <p>${t("العرض")}: ${printer.widthMm} ${t("مم")}</p>
    <p>${stamp}</p>
    <p>لو وصلت الورقة دي، الطابعة شغالة تمام.</p>
    <p>١٢٣٤٥٦٧٨٩٠ — 1,234.50</p>
  </div>`;
  const canvas = await renderDocCanvas(html, headDots(printer.widthMm), mmToPx(printableWidthMm(paper)));
  await sendToPrinter(printer, escPosRaster(canvas));
}
