import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { getPaper, getPrintRoute, mmToPx, printableWidthMm, setPrintRoute, type Paper } from "@/lib/print-settings";
import { openRawbt, rawbtImageLink, rawbtLink, rawbtSupported } from "@/lib/rawbt";
import { printHtml, renderDocCanvas } from "@/lib/share";
import { cairoStamp } from "@/lib/cairo-time";
import { flowTrace } from "@/lib/flow-trace";
import { printerMessage, printerNativeSupported, savedPrinterConfig, sendToPrinter, type SavedPrinter } from "@/lib/receipt-printer";
import { ThermalPrintError, bleSupported, escPosRaster, failureText, headDots, pickPrinter, printCanvasToSaved, savedPrinter } from "@/lib/thermal-ble";

/** The technical half of a failure, shown small under the sentence so a screenshot carries the cause. */
function detailOf(error: unknown): string {
  if (error instanceof ThermalPrintError) return error.detail;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "";
}

/** «مختارتش طابعة» مش فشل: مينا دوس «رجوع». مالوش لازمة خطأ أحمر ولا زرار. */
function cancelled(error: unknown): boolean {
  return error instanceof ThermalPrintError && error.kind === "cancelled";
}

/**
 * الورق اللي بيتطبع عليه فعلاً = عرض الطابعة المختارة، مش إعداد الجهاز.
 *
 * `headDots` بتاخد نقط رأس الطابعة (٥٧٦/٣٨٤) من عرض الطابعة، و`printableWidthMm` بتاخد عرض الورق
 * من الإعدادات: طابعة ٥٨ مم وإعداد ٨٠ مم كانت بترسم على ٢٧٢px وتكبّسها في ١٨١px (النسبة ١٫٤١ بدل
 * ٢٫١٢)، والرسم معمول لـ٧٢ مم فبيتزنق في ٤٨ مم. الاتنين لازم ياخدوا من نفس الرقم.
 */
const paperOfWidth = (widthMm: 58 | 80): Paper => (widthMm === 58 ? "thermal58" : "thermal80");

/**
 * كمبيوتر بلا RawBT وبلا جسر التطبيق: مفيش طابعة بلوتوث يختارها، والمسار كان بيسكت خالص.
 *
 * مينا دوس «طباعة» على الكمبيوتر بورق ٥٨ مم فما حصلش أي حاجة: لا نافذة، لا رسالة، لا تحميل
 * (٢٣ ديسمبر ٢٠٢٦) — البرنامج دخل مسار البلوتوث ومستنى طابعة مش موجودة. على الكمبيوتر مفيش
 * RawBT ومفيش جسر أندرويد، فطريق الورق الوحيد هو نافذة الطباعة، وهي بتطبع بعرض الورق من الإعدادات.
 */
const desktopWithoutPrinterRoute = () => !rawbtSupported() && !printerNativeSupported();

/** The toast that says «اطبع صفحة N من M»: واحد بعنوان ثابت، بيتقفل لما الصفحات تخلص. */
const PAGES_TOAST = "print-pages";

/** The way out of a failed print: RawBT if it is on the phone, and the printer is the classic kind. */
function failureAction(error: unknown, toRawbt: () => void): { label: string; onClick: () => void } | undefined {
  if (!rawbtSupported()) return undefined;
  // A printer the browser connected to but cannot write to is the classic (SPP) kind. RawBT is the
  // route that works for it, and leaving it unset means the same failure on every print.
  if (error instanceof ThermalPrintError && error.kind === "no-writable") {
    return {
      label: t("خلي RawBT هو مسار الطباعة"),
      onClick: () => {
        setPrintRoute("rawbt");
        toast.success(t("من هنا ورايح الطباعة على RawBT"));
        toRawbt();
      },
    };
  }
  return { label: t("جرّب RawBT"), onClick: toRawbt };
}

/**
 * A document too long for one RawBT job, printed as several: every page its own raster and its own
 * job. RawBT hands control back after each job, so the next page waits for a tap (a link can only be
 * opened from a tap), with the count on the button. Short documents (one page) go through printDoc.
 */
/**
 * Prints the pages, and answers whether a job was really handed to a printer.
 *
 * A4 goes through the system dialog, which returns whether he printed or pressed «إلغاء»: the answer
 * is false, and the caller must not treat the sheet as printed (it used to clear the «رقمها اتغيّر»
 * notice just because the window opened).
 */
export async function printDocPages(pages: string[], opts?: { text?: string }): Promise<boolean> {
  if (pages.length <= 1) return printDoc(pages[0] ?? "", opts);
  const paper = getPaper();
  if (paper === "a4") {
    // A4 ورقة واحدة: المتصفح بيقسّمها بنفسه على حدود الصفحة. تقسيم ٥٥ صف بتاع الحراري كان بيطلع
    // «صفحة» ١٫٤٦ ورقة، والأوراق ملزوقة من غير `break-before`.
    printHtml(pages.join(""));
    return false;
  }
  const thermal = paper === "thermal58" ? "thermal58" : "thermal80";
  const widthMm = thermal === "thermal58" ? 58 : 80;
  const total = pages.length;

  // The printer he picked in settings: every page straight to it, no dialog in between.
  const nativePrinter = printerNativeSupported() ? savedPrinterConfig() : null;
  if (nativePrinter) {
    try {
      const pagePaper = paperOfWidth(nativePrinter.widthMm);
      const trace = flowTrace("print", "طباعة صفحات", 0);
      for (const page of pages) {
        const canvas = await trace.time("draw", () =>
          renderDocCanvas(page, headDots(nativePrinter.widthMm), mmToPx(printableWidthMm(pagePaper))),
        );
        const bytes = await trace.time("raster", () => escPosRaster(canvas));
        await trace.time("send", () => sendToPrinter(nativePrinter, bytes));
      }
      trace.flush();
      toast.success(t("اتبعتت للطابعة"));
      return true;
    } catch (error) {
      console.warn("[print]", detailOf(error));
      if (!cancelled(error)) {
        toast.error(printerMessage(error), {
          duration: 12000,
          action: rawbtSupported() ? { label: t("جرّب RawBT"), onClick: () => void printDocPagesRawbt(pages) } : undefined,
        });
      }
    }
  }

  if (desktopWithoutPrinterRoute()) {
    // نافذة الطباعة، ومعاها سطر يقول ليه الورق خرج منها — ممنوع منع صامت.
    toast(t("مفيش طابعة بلوتوث على الكمبيوتر — الطباعة الحرارية بتخرج من نافذة الطباعة، اختار الطابعة من هناك."), {
      duration: 8000,
    });
    printHtml(pages.join(""));
    return false;
  }

  if (rawbtSupported() && getPrintRoute() === "rawbt") {
    return printDocPagesRawbt(pages);
  }
  if (!bleSupported()) {
    if (rawbtSupported()) return printDocPagesRawbt(pages);
    printHtml(pages.join(""));
    return false;
  }
  try {
    let printer = savedPrinter();
    if (!printer) printer = await pickPrinter(widthMm);
    for (const page of pages) {
      // الورق من عرض الطابعة اللي اتوصلنا بيها، مش من إعداد الجهاز.
      const pagePaper = paperOfWidth(printer.widthMm);
      const canvas = await renderDocCanvas(page, headDots(printer.widthMm), mmToPx(printableWidthMm(pagePaper)));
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
    return true;
  } catch (error) {
    if (cancelled(error)) return false;
    const detail = detailOf(error);
    console.warn("[print]", detail);
    toast.error(failureText(error), {
      duration: 15000,
      description: detail || undefined,
      action: failureAction(error, () => void printDocPagesRawbt(pages)),
    });
    return false;
  }
}

/** The same pages through RawBT, one job each, with one toast that carries the next-page button. */
async function printDocPagesRawbt(pages: string[]): Promise<boolean> {
  const paper = getPaper();
  const thermal = paper === "thermal58" ? "thermal58" : "thermal80";
  const widthMm = thermal === "thermal58" ? 58 : 80;
  const total = pages.length;
  const rawbtPage = async (i: number): Promise<boolean> => {
    try {
      const canvas = await renderDocCanvas(pages[i]!, headDots(widthMm), mmToPx(printableWidthMm(thermal)));
      let link = rawbtLink(escPosRaster(canvas));
      if (!link.ok) link = rawbtImageLink(canvas.toDataURL("image/jpeg", 0.8));
      if (!link.ok) {
        toast.dismiss(PAGES_TOAST);
        toast.error(t("الورقة طويلة على رابط RawBT. استخدم «مشاركة PDF»."));
        return false;
      }
      openRawbt(link.url);
      if (i + 1 < total) {
        // واحد بعنوان ثابت: كان كل صفحة بتفتح توست بلا عنوان ومدته لانهائية، فتقرير ٤٠٠ صنف
        // بيسيب ٧ توستات دائمة و٧ زراير بتعيد طبع صفحات قديمة.
        toast(t("اتطبعت صفحة {a} من {b}", { a: i + 1, b: total }), {
          id: PAGES_TOAST,
          duration: Infinity,
          action: { label: t("اطبع صفحة {a} من {b}", { a: i + 2, b: total }), onClick: () => void rawbtPage(i + 1) },
        });
      } else {
        toast.dismiss(PAGES_TOAST);
        toast.success(t("خلصت كل الصفحات"));
      }
      return true;
    } catch (error) {
      toast.dismiss(PAGES_TOAST);
      if (cancelled(error)) return false;
      toast.error(failureText(error), { description: detailOf(error) || undefined, duration: 15000 });
      return false;
    }
  };
  return rawbtPage(0);
}

/**
 * One way out to paper, for every printed document: the receipt, the report, the statement.
 *
 * A4 goes to the system print dialog, because that is a real office printer. Thermal paper never
 * goes through a dialog: the document is drawn at 72mm and captured at the print head's own dot
 * count, then handed straight to RawBT or sent over Bluetooth. That is the only way the page keeps
 * its width, because a PDF handed to a print service gets re-fitted to A4 and comes out tiny.
 */
export async function printDoc(inner: string, opts?: { text?: string }): Promise<boolean> {
  const paper = getPaper();
  if (paper === "a4") {
    printHtml(inner);
    // The dialog does not say whether the paper came out; the caller must not assume it did.
    return false;
  }
  const thermal = paper === "thermal58" ? "thermal58" : "thermal80";
  const widthMm = thermal === "thermal58" ? 58 : 80;

  const toRawbt = async (): Promise<boolean> => {
    try {
      const canvas = await renderDocCanvas(inner, headDots(widthMm), mmToPx(printableWidthMm(thermal)));
      let link = rawbtLink(escPosRaster(canvas));
      if (!link.ok) link = rawbtImageLink(canvas.toDataURL("image/jpeg", 0.8));
      if (!link.ok) {
        toast.error(t("الورقة طويلة على رابط RawBT. استخدم «مشاركة PDF»."));
        return false;
      }
      openRawbt(link.url);
      return true;
    } catch (error) {
      if (cancelled(error)) return false;
      toast.error(failureText(error), { description: detailOf(error) || undefined, duration: 15000 });
      return false;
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
      const pagePaper = paperOfWidth(nativePrinter.widthMm);
      // الطباعة بتتقاس تلات خطوات، كل مرة: تجهيز الورقة · تحويلها لصورة · الإرسال للطابعة.
      const trace = flowTrace("print", "طباعة", 0);
      const canvas = await trace.time("draw", () =>
        renderDocCanvas(inner, headDots(nativePrinter.widthMm), mmToPx(printableWidthMm(pagePaper))),
      );
      const bytes = await trace.time("raster", () => escPosRaster(canvas));
      await trace.time("send", () => sendToPrinter(nativePrinter, bytes));
      trace.flush();
      toast.success(t("اتبعتت للطابعة"), { id: waiting });
      return true;
    } catch (error) {
      console.warn("[print]", detailOf(error));
      if (!cancelled(error)) {
        toast.error(printerMessage(error), {
          id: waiting,
          duration: 12000,
          action: rawbtSupported() ? { label: t("جرّب RawBT"), onClick: () => void toRawbt() } : undefined,
        });
      } else {
        toast.dismiss(waiting);
      }
    }
  }

  if (desktopWithoutPrinterRoute()) {
    toast(t("مفيش طابعة بلوتوث على الكمبيوتر — الطباعة الحرارية بتخرج من نافذة الطباعة، اختار الطابعة من هناك."), {
      duration: 8000,
    });
    printHtml(inner);
    return false;
  }

  if (rawbtSupported() && getPrintRoute() === "rawbt") {
    return toRawbt();
  }
  if (!bleSupported()) {
    if (rawbtSupported()) return toRawbt();
    printHtml(inner);
    return false;
  }

  try {
    let printer = savedPrinter();
    if (!printer) printer = await pickPrinter(widthMm);
    const pagePaper = paperOfWidth(printer.widthMm);
    const canvas = await renderDocCanvas(inner, headDots(printer.widthMm), mmToPx(printableWidthMm(pagePaper)));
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
    return true;
  } catch (error) {
    if (cancelled(error)) return false;
    const detail = detailOf(error);
    console.warn("[print]", detail);
    toast.error(failureText(error), {
      duration: 15000,
      description: detail || undefined,
      action: failureAction(error, () => void toRawbt()),
    });
    return false;
  }
}

/**
 * A short test page for the printer screen: if this paper comes out, the printer, the cable or the
 * Wi-Fi and the width are all right, and he can go back to printing invoices.
 */
export async function printTestReceipt(printer: SavedPrinter): Promise<void> {
  const paper = paperOfWidth(printer.widthMm);
  const stamp = cairoStamp(new Date());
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
