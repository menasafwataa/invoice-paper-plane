import type { AppSettings, Invoice, InvoiceItem, Order, Payment, Quotation } from "./types";
import { readFirstOpen } from "./first-open";
import { storedUserId } from "./auth-session";
import { invoiceTypeLabel, invoiceExtras, isPurchaseSide } from "./types";
import { currencyOf, formatDate, formatDateTime, formatMoney, formatQty, invoiceNo, latinDigits, moneyWithCurrency, round2 } from "./format";
import { directionOf, remainingOf, voucherEffect } from "./accounting";
import { storedBlockOf } from "./invoice-balance-block";
import { coveredFromAccountFor, paidShownFor, remainingShownFor } from "./paid-shown";
import { getDir, getLang, t } from "./i18n";
import { cairoDay, cairoStamp } from "./cairo-time";
import { returnAccountEffect, type InvoiceBalance, type StatementRow } from "./accounting";
import { getPaper as storedPaper, pageCss, paperWidthPx, printableWidthMm, pxToMm, type Paper } from "./print-settings";
import { withDeadline } from "./offline-errors";

/** A document can ask for a specific paper (the invoice PDF is always A4); otherwise the device setting applies. */
let paperOverride: Paper | null = null;
const getPaper = (): Paper => paperOverride ?? storedPaper();
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { logoScale, textScale } from "@/lib/print-settings";
import { blobToBase64, isNativeApp, nativeCall, nativeCallJson, openExternal } from "./native-bridge";
import { paginate } from "./pdf-pages";
import { readLogos, saveLogo } from "./logo-store";

/** Public URL of the company logo (the branding bucket is public). */
/**
 * **اسم المحل اللي بيطبع على الورق** (٢٤ ديسمبر ٢٠٢٦): كان `settings?.store_name || "مبيعاتي"` — اسم
 * محل مش موجود بيتطبع على كشف حساب بيروح للمدير أو العميل. «مبيعاتي» كانت اسم قديم اتساب كافتراضي.
 * الدالة دي بترجّع الاسم المسجّل بس، ومن غير اسم بترجّع **فاضي** — والمستند ما يطبعش السطر خالص.
 */
export function shopName(settings: { store_name?: string | null } | null | undefined): string {
  return String(settings?.store_name ?? "").trim();
}

export function logoPublicUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  const { data } = supabase.storage.from("branding").getPublicUrl(path);
  return data?.publicUrl ?? null;
}

/**
 * The logo's own bytes, fetched once and kept for the session.
 *
 * A printed page is a canvas capture, and a canvas cannot draw an image it was not allowed to read:
 * when the fetch behind the logo fails, the capture drops it and the paper comes out with no logo at
 * all. Holding the bytes means the paper carries the logo even if the network drops at print time.
 */
const logoBytes = new Map<string, string>();

/**
 * **حد للصور اللي في الرام** (٢٢ ديسمبر ٢٠٢٦): الشعار كان بيتحفظ لكل شركة ويفضل للأبد في الجلسة.
 * شعار ٥١٢ بكسل بـbase64 ممكن يوصل ١٠٠ كيلو، ومش كل الشركات على جهاز واحد — بس اللي بيتفتح
 * بيتحفظ وما بيتشالش. دلوقتي آخر ٤ شعارات بس؛ اللي برّه بيتقري من التخزين وقت الطباعة.
 */
const LOGO_KEEP = 4;

function trimLogoCache(): void {
  while (logoBytes.size > LOGO_KEEP) {
    const oldest = logoBytes.keys().next().value as string | undefined;
    if (oldest === undefined) return;
    logoBytes.delete(oldest);
  }
}

/**
 * A logo chosen on this phone that has not been uploaded yet.
 *
 * The printed page is the one place the new logo has to show up immediately: a shop that sets its
 * logo with no signal and prints an invoice five minutes later must not get the old logo on the
 * paper. The bytes are kept here (and in the phone's own storage) until the upload lands, and the
 * print takes them ahead of the path the server knows.
 */
const PENDING_LOGO_KEY = "plogo-v1";

let pendingLogoDataUrl: string | null = (() => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(PENDING_LOGO_KEY);
  } catch {
    return null;
  }
})();

export function setPendingLogo(dataUrl: string | null): void {
  pendingLogoDataUrl = dataUrl;
  try {
    if (typeof localStorage === "undefined") return;
    if (dataUrl) localStorage.setItem(PENDING_LOGO_KEY, dataUrl);
    else localStorage.removeItem(PENDING_LOGO_KEY);
  } catch {
    // A phone that cannot keep it still prints it from memory for this run.
  }
}

export function pendingLogo(): string | null {
  return pendingLogoDataUrl;
}

/** The picture he just picked, cut down to print size and kept for the paper before any upload. */
export async function rememberPendingLogoFile(file: File): Promise<void> {
  try {
    setPendingLogo(await shrinkToDataUrl(file, 512));
  } catch {
    // A picture the phone cannot read is still uploaded later; the paper keeps what it had.
  }
}

/** Reads the logo the phone already holds into memory, so a print needs no network at all. */
export async function hydrateLogoCache(): Promise<void> {
  try {
    for (const row of await readLogos()) logoBytes.set(row.url, row.dataUrl);
    trimLogoCache();
  } catch {
    // A phone that cannot read its own storage prints the logo the way it did before.
  }
}

/** Keeps the bytes on the device from now on: memory for this run, storage for the next one. */
function keepLogo(url: string, dataUrl: string): void {
  logoBytes.set(url, dataUrl);
  trimLogoCache();
  void saveLogo(url, dataUrl).catch(() => undefined);
}

export async function warmLogo(path: string | null | undefined): Promise<void> {
  const url = logoPublicUrl(path);
  if (!url || url.startsWith("data:") || logoBytes.has(url)) return;
  // A phone on a weak connection drops one attempt often enough to matter; three tries is cheap.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!response.ok) throw new Error(`status ${response.status}`);
      const blob = await response.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      keepLogo(url, dataUrl);
      return;
    } catch {
      // No bytes this time: the plain URL still goes into the page and the capture tries again.
    }
  }
}

/**
 * The logo the moment it is chosen: the bytes are in the app's hands already, so they are kept right
 * away instead of being fetched again later. The print then carries the logo even if the phone never
 * sees the network again.
 */
export async function rememberLogoFile(path: string | null | undefined, file: File): Promise<void> {
  const url = logoPublicUrl(path);
  if (!url) return;
  try {
    keepLogo(url, await shrinkToDataUrl(file, 512));
  } catch {
    // A phone that cannot read the picture still uploaded it; the print falls back to fetching it.
  }
}

/** A logo is printed at 40-64px high, so the bytes kept for printing are cut down to that size. */
async function shrinkToDataUrl(file: File, maxWidth: number): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxWidth / Math.max(1, bitmap.width));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    // White behind it: a logo with a transparent background must not print as a black box.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close?.();
  }
}

/** The logo to put in a printed page: the bytes we already hold when we have them. */
export function logoSrc(path: string | null | undefined): string | null {
  // The logo picked on this phone wins until it is uploaded: the paper shows what he chose.
  if (pendingLogoDataUrl) return pendingLogoDataUrl;
  const url = logoPublicUrl(path);
  if (!url) return null;
  return logoBytes.get(url) ?? url;
}

function logoImg(settings: AppSettings | null | undefined): string {
  const url = logoSrc(settings?.logo_path);
  return url ? `<img src="${escapeHtml(url)}" alt="" crossorigin="anonymous" style="max-height:64px;max-width:180px;object-fit:contain;margin-bottom:6px" />` : "";
}

export function escapeHtml(s: string | null | undefined): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * النسبة كما تُكتب على الشاشة والورق والواتساب: خانتان عشريتان على الأكثر.
 *
 * عروض الكميات بتتحوّل من مبلغ إلى نسبة بأربع خانات (`Math.round(pct * 10000) / 10000` في
 * `promotions.ts`)، فسطر عليه عرض كان بيطبع «(−30.003%)» على الشاشة والورق والرسالة. الرقم نفسه
 * ما بيتغيّرش، اللي بيتغيّر هو كتابته.
 */
export function pctText(pct: number | string | null | undefined): string {
  return String(Math.round((Number(pct) || 0) * 100) / 100);
}

/** The number as WhatsApp wants it: digits only, with the store's country code instead of a leading 0. */
export function whatsappDigits(phone?: string | null, countryCode = "20"): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = countryCode + digits.slice(1);
  /**
   * **رقم موبايل مصري بلا صفر** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦): رقم متخزّن ١٠ خانات بيبدأ بـ١
   * (1001234567) كان بيروح على `wa.me/1001234567` — محادثة حد تاني في بلد تاني، والفاتورة تتبعت
   * لغير العميل. رسالة تروح لحد غريب أسوأ من رقم ما يفتحش: بنضيف كود الدولة (٢٠) للرقم ده.
   * الشرط مضيّق عن قصد: ١٠ خانات بالظبط، تبدأ بـ١، والدولة ٢٠ — أي حاجة تانية زي ما هي.
   */
  else if (countryCode === "20" && digits.length === 10 && digits.startsWith("1")) digits = countryCode + digits;
  return digits;
}

/** Builds a wa.me link. Local numbers starting with 0 get the store's country code. */
export function whatsappUrl(text: string, phone?: string | null, countryCode = "20"): string {
  return `https://wa.me/${whatsappDigits(phone, countryCode)}?text=${encodeURIComponent(text)}`;
}

/**
 * A document on its way to the customer: the phone's own share sheet (WhatsApp included, file
 * attached) when it can carry a file, otherwise the file is downloaded and WhatsApp opens on the
 * customer's chat with the text ready, so he only has to attach it. Nothing leaves without his tap.
 */
export async function sharePdfToWhatsapp(
  inner: string,
  fileName: string,
  text: string,
  phone?: string | null,
  countryCode = "20",
): Promise<"shared" | "chat-opened" | "failed"> {
  /**
   * **مفيش تاب بيتفتح قبل ما الملف يتعمل** (٢٣ ديسمبر ٢٠٢٦): الزرار كان بيفتح `wa.me` في تاب،
   * والمستخدم يشوف تاب فاضي ويفتكر إن التصدير بايظ — والملف مكانش نزل. دلوقتي: الملف الأول، ولو
   * فشل بنقول السبب ومش بنفتح أي حاجة؛ ولو نزل بنقول «الملف نزل في التنزيلات» وبعدها المحادثة.
   */
  let result: Awaited<ReturnType<typeof sharePdf>>["result"];
  try {
    ({ result } = await sharePdf(inner, fileName));
  } catch (error) {
    console.warn("[pdf]", error instanceof Error ? error.message : String(error));
    return "failed";
  }
  if (result === "shared") return "shared";
  /**
   * **الفشل ما يتقالش عليه «فتحت واتساب»** (٢٢ ديسمبر ٢٠٢٦، مينا: «مشاركة الواتساب مش شغالة»).
   * قبل كده أي نتيجة غير "shared" كانت بتفتح المحادثة **بالكلام بس** — الشاشة تبان شغالة والملف
   * ما اتبعتش. دلوقتي: لو الشيت فشل بنقول فشل، ولو الملف اتنزّل على الجهاز بنقول إنه محتاج يتشبك
   * بإيده. الفتح بالكلام لوحده مش نجاح.
   */
  if (result === "downloaded") {
    openExternal(whatsappUrl(text, phone, countryCode));
    return "chat-opened";
  }
  return "failed";
}

export function openWhatsapp(text: string, phone?: string | null, countryCode?: string) {
  openExternal(whatsappUrl(text, phone, countryCode));
}

/** What actually happened, so a screen can tell him the truth instead of a success it did not get. */
/**
 * **النسخ بيتنفّذ في مكان واحد** (٢٧ ديسمبر ٢٠٢٦): `clipboard.ts` هو التنفيذ الوحيد، و`share.ts` بيعيد
 * التصدير منه. قبل كده كان فيه نسختين — واحدة هنا وواحدة في `clipboard.ts` — وأي تعديل في واحدة كان
 * بيسيب التانية. الشاشات الخفيفة (زي «عن البرنامج») بتستورد `clipboard.ts` على طول عشان ما تشيلش
 * jsPDF معاها، وكل اللي بيستورد من `share.ts` لسه شغال زي ما هو.
 */
import { copyToClipboard } from "./clipboard";

export { copyToClipboard, legacyCopyText } from "./clipboard";

export type ShareTextResult = "shared" | "copied" | "cancelled" | "failed";

/**
 * اللي الشاشة تعمله بعد محاولة مشاركة النص. `fallback` معناها: ما اتشاركش ولا اتنسخ — لازم يفتح
 * حوار فيه النص نفسه + نسخ + تنزيل PDF، وأبدًا ما يقف ساكت.
 */
export type ReportShareAction = "shared" | "cancelled" | "fallback";

export function reportShareAction(result: ShareTextResult): ReportShareAction {
  if (result === "shared") return "shared";
  // «اتقفلت» قرار المستخدم: الشاشة تقولها بس، ما تفتحش حوار فوقيه.
  if (result === "cancelled") return "cancelled";
  return "fallback";
}

export async function shareText(text: string): Promise<ShareTextResult> {
  // Inside the APK the WebView has no navigator.share at all: the app's own sheet carries the text.
  if (isNativeApp()) {
    try {
      await nativeCall("shareText", { text, title: t("مشاركة") });
      return "shared";
    } catch {
      /* older APK without the method, or the sheet refused: try the browser paths */
    }
  }
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return "shared";
    } catch (e) {
      // A cancelled sheet is not a failure and must not turn into "copied, done".
      if ((e as DOMException)?.name === "AbortError") return "cancelled";
      /* NotAllowedError and the rest: fall through and copy, and say that is what happened */
    }
  }
  // الحافظة: Clipboard API الأول، وبعدها الطريق القديم. لو الاتنين فشلوا، «failed» صريحة.
  return (await copyToClipboard(text)) ? "copied" : "failed";
}

const promoSaved = (items: Array<{ promo_discount?: number | null }>) => items.reduce((s, it) => s + (Number(it.promo_discount) || 0), 0);

/**
 * Who a balance favors, من ناحية المحل: «(لنا)» لما الفلوس علينا لنا، و«(علينا)» لما إحنا مدينين.
 *
 * الكلمتين دول كانوا بيتقالوا بمعنيين مختلفين: الكشف كان بيقول «(عليكم)» بمعنى «العميل عليه»,
 * وشاشة الحسابات كانت بتقول «(عليكم)» بمعنى «إحنا علينا». نفس الكلمتين بعكس المعنى, وده اللي خلّى
 * رجل الكشف تبان معكوسة. من هنا ورايح الاصطلاح واحد في كل المخرجات: الكشف، PDF، واتساب، الطباعة.
 */
export function balanceSide(amount: number, purchaseSide: boolean): string {
  const value = Number(amount) || 0;
  // صفر مش دين على حد: مفيش كلمة تتكتب أصلًا.
  if (Math.abs(value) < 0.004) return "";
  const owedToShop = purchaseSide ? value < 0 : value > 0;
  return owedToShop ? t("(لنا)") : t("(علينا)");
}

/**
 * The figure as it reads beside a direction label.
 *
 * The label already says who the money is for, so the sign is dropped from the number: «-100 (لكم)»
 * is two negatives in one line and leaves the person working out which one wins. The signed value is
 * untouched everywhere it is stored, summed and compared - this is only how it is written next to
 * its own label.
 */
export function sideAmount(amount: number | string | null | undefined): number {
  return Math.abs(Number(amount) || 0);
}

export interface AccountLine {
  label: string;
  value: string;
  /** The last line, the one the eye lands on. */
  strong?: boolean;
}

/**
 * The four lines every output of an invoice carries, in this order and always together:
 * الحساب السابق، إجمالي الفاتورة، المدفوع، الحساب الحالي. Print, PDF, share and the text for WhatsApp
 * all read this one function, so no surface can drop or reorder a line. When the balance could not
 * be worked out the two account lines stay and say «الرصيد غير متاح». With no customer at all there is
 * no account: total, paid, and what is left of this invoice.
 * A return has no paid line.
 */
export function accountLines(
  invoice: Invoice,
  bal: InvoiceBalance | undefined,
  money: (n: number | string | null | undefined) => string,
  side: (amount: number, purchaseSide: boolean) => string,
): AccountLine[] {
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";
  const unavailable = t("الرصيد غير متاح");
  const withSide = (label: string, amount: number) => [label, side(amount, purchaseSide)].filter(Boolean).join(" ");
  // Beside a direction label the figure is its magnitude: the label is what says which way it goes.
  const figure = (amount: number) => (side(amount, purchaseSide) ? money(sideAmount(amount)) : money(amount));
  const out: AccountLine[] = [];
  // الإجمالي المحسوب من السطور اللي فوقه (بيستخدم في «الباقي» تحت كمان).
  let grand: number | null = null;
  /**
   * **المخزّن على الفاتورة أولًا** (٢٨ ديسمبر ٢٠٢٦): الفاتورة بتحفظ بلوك الحساب وقت الحفظ، وكل مخرج
   * (A4 · حراري · PDF · واتساب) بيقرا المخزّن — فالورق اللي خرج للعميل ما بيتغيّرش لما قايمة على
   * الجهاز تبقى ناقصة. الفاتورة القديمة مالهاش بلوك وبتكمل بالحساب الحقيقي زي ما كانت.
   */
  const stored = storedBlockOf(invoice);
  const shownTotal = stored ? stored.total : Number(invoice.total) || 0;
  // حساب الطرف موجود بس لما الفاتورة مربوطة بعميل/مورد مسجّل. اسم مكتوب على فاتورة نقدية مش حساب:
  // الورق بيسيب سطري «الحساب السابق» و«الحساب الحالي» خالص، ويطبع «الباقي» بعد «المدفوع».
  // (قرار مينا، ١٧ ديسمبر ٢٠٢٦ — الورق النقدي ما يطبعش «غير متاح» ولا «صفر».)
  const hasParty = !!invoice.party_id;
  /** «الحساب السابق» المعروض — حيّ لو متاح، وإلا المخزّن. بيستخدمه سطر «الإجمالي» كمان. */
  let previousShown: number | undefined;
  // **خمسة سطور** (قرار مينا، ١٩ ديسمبر ٢٠٢٦): سابق · فاتورة · **إجمالي** · مدفوع · باقي.
  // سطر «الإجمالي» هو اللي كان ناقص: الحساب السابق + إجمالي الفاتورة. بمثاله — عليه ١٠٬٠٠٠ وفاتورة
  // ٥٬٠٠٠ دفع منها ٧٬٠٠٠ ⇒ الورق لازم يقول **١٥٬٠٠٠**، وبعده «مدفوع ٧٬٠٠٠» و«باقي ٨٬٠٠٠».
  // من غيره الورق كان بيقفز من «إجمالي الفاتورة ٥٬٠٠٠» على «المدفوع ٧٬٠٠٠» والعميل يقرا إنه دفع
  // أكتر من الفاتورة. سطر «الحساب بعد الفاتورة» بقى اسمه «الباقي» لأنه هو نفسه الرصيد بعد الفاتورة.
  if (hasParty) {
    // **كل سطور الحساب من نفس اللحظة** (قرار مينا ٣٠ ديسمبر: الاتنين حيّين): الحيّ أولًا، والبلوك
    // المخزّن شبكة أمان لما الرصيد الحيّ مش متاح.
    const previous = bal ? bal.previous : stored ? stored.previous : undefined;
    previousShown = previous;
    out.push({
      label: previous !== undefined ? withSide(t("الحساب السابق"), previous) : t("الحساب السابق"),
      value: previous !== undefined ? figure(previous) : unavailable,
    });
  }
  out.push({ label: t("إجمالي الفاتورة"), value: money(shownTotal) });
  // **المرتجع مابيتجمعش** (١٩ ديسمبر ٢٠٢٦): «الإجمالي = السابق + الفاتورة» صح على فاتورة وغلط على
  // مرتجع. ورقة مرتجع حقيقية (سابق ١٥٠ · مرتجع ٩٥ · رجع كاش ٧٠) كانت تطبع «الإجمالي ٢٤٥» وتحته
  // «الباقي ١٢٥». وحتى بعد ما اتحوّل لإجمالي الأثر، السطر بقى **مكرر** لـ«الباقي» (١٢٥ = ١٢٥) وبيعيد
  // نفس الرقم مرتين من غير ما يقول إن ٧٠ رجعت كاش — العميل بيطرح ١٥٠ − ٩٥ = ٥٥ ومش لاقي تفسير
  // للـ١٢٥. الصح: السابق · المرتجع · **ردّ كاش** · الباقي = ١٥٠ − ٩٥ + ٧٠ = ١٢٥.
  // **سطر «الإجمالي» في كل مخرج، لكل مستند** (قاعدة مينا، ٢٠ ديسمبر ٢٠٢٦): الحساب السابق ·
  // إجمالي الفاتورة · الإجمالي · المدفوع · الباقي. كان بيتشال من المرتجع عشان ما يكررش «الباقي»،
  // والقاعدة بتقول إن الخمس سطور تفضل — والمرتجع بيتحسب باثره الحقيقي (`−الإجمالي + الكاش`) مش
  // بالجمع الأعمى، فالإجمالي بيطلع مساوي «الباقي» لما مفيش مدفوع ومتسق مع كشف الحساب.
  if (hasParty) {
    // المرتجع: الإجمالي = السابق **− قيمة المرتجع** (قاعدة مينا، ٢٠ ديسمبر ٢٠٢٦). «الباقي» تحتيه
    // بيفضل على الرصيد الحقيقي (اللي بيرجّع الكاش بيقلّ عنه بقيمة الكاش)، و«ردّ كاش» سطر إضافي
    // بيشرح الفرق — فالورقة بتقول السطور الخمسة كلها وكل رقم له تفسير.
    // **الخمسة سطور دايمًا، حتى لو رقم مكرر**: قرار مينا (١٩–٢٠ ديسمبر ٢٠٢٦) إن شكل الفاتورة
    // اللي بيشوفها العميل يفضل واحد. المراجع شاف «تلات سطور بنفس الرقم» وطلب شيلها — ده قرار مينا
    // مش عيب ورق (٢٣ ديسمبر ٢٠٢٦)، فما تتشالش.
    const shown = isReturn ? -shownTotal : shownTotal;
    /**
     * **الإجمالي بيتحسب من السطرين اللي فوقه، مش من رقم مخزّن** (٢٩ ديسمبر ٢٠٢٦، مينا: فاتورة
     * L-CR-16729 — «الحساب السابق ٢٬٠٨٤ · إجمالي الفاتورة ٦٬٨٨٠ · الإجمالي ٤٬٧٩٦»).
     *
     * البلوك المخزّن على الفاتورة كان فيه `previous` و`grand` مش متسقين (٤٬٧٩٦ = ٦٬٨٨٠ − ٢٬٠٨٤)،
     * فالورق طبع رقم مينفعش يطلع من السطرين اللي فوقه. الرقم المخزّن ما بيتغيّرش — بس الورق ما
     * بيطبعش رقم مستحيل: الإجمالي = الحساب السابق + إجمالي الفاتورة (والمرتجع: −).
     */
    // الإجمالي دايمًا من نفس «الحساب السابق» اللي فوقه (حيّ لو الحيّ متاح).
    grand = previousShown !== undefined ? round2((Number(previousShown) || 0) + shown) : null;
    out.push({
      label: t("الإجمالي"),
      value: grand === null ? unavailable : figure(grand),
    });
  }
  if (isReturn && hasParty) {
    const cash = Math.max(Number(invoice.refund_cash) || 0, 0);
    if (cash > 0) out.push({ label: t("ردّ كاش"), value: money(cash) });
  }
  // «المدفوع» في كل مستند (قاعدة مينا، ٢٠ ديسمبر ٢٠٢٦): على المرتجع مفيش فلوس اتحصّلت، فالسطر
  // بيظهر بـ«٠» — غيابه كان بيخلي ورقة المرتجع ٣ أو ٤ سطور بدل الخمسة.
  // على الفاتورة: اللي اتحسب فعلًا = مدفوعها + أي سند مربوط بيها (مش `paid_amount` لوحده).
  /**
   * **«المدفوع» ما يطبعش صفر وهو مش عارف** (٢٢ ديسمبر ٢٠٢٦): كان بياخد `paid_amount` لوحده لما الرصيد
   * مش متاح، والسند المربوط مش داخل — فالورقة تقول مدفوع أقل من الحقيقة. دلوقتي «—» زي أي رقم ناقص.
   */
  // **المدفوع ما يقولش «غير متاح» وهو معروف** (٢٣ ديسمبر ٢٠٢٦، ٢٨٥): فاتورة نقدي ٣٣ ج.م مدفوعة
  // بالكامل كانت الورقة تطبع «المدفوع — الرصيد غير متاح» والعميل بياخد ورقة بمعلومة ناقصة. الفاتورة
  // النقدية اللي مالهاش حساب طرف بتحمل مدفوعها في صفها نفسه (`paid_amount`) — نفس الحقل اللي الشاشة
  // بتقرا منه — فالورقة تقرا منه بدل ما تقول مش عارف.
  // **المدفوع والباقي من نفس اللحظة** (٣٠ ديسمبر ٢٠٢٦): الباقي اللي تحت هو اللي بيتطبع، فالمدفوع
  // بيتحسب منه — الإجمالي − الباقي + الزيادة. قبل كده كان بياخد `stored.paid` (لحظة الحفظ) جنب باقي
  // محسوب دلوقتي، فورقة فاتورة اتحصّل جزء منها بعد الحفظ تطبع «مدفوع ٠» و«باقي ٤٬٠٠٠».
  // **الأثر هو المرجع** (٣٠ ديسمبر ٢٠٢٦): المدفوع = الإجمالي − الأثر، والباقي = الأثر، والرصيد بعد
  // المستند = السابق + الأثر. كده البلوك بيقفل، وكل رقم فيه = رقم كشف الحساب.
  const effectShown: number | null = bal
    ? round2(Number(bal.effect) || 0)
    : stored
      ? round2(Number(stored.effect) || 0)
      : null;
  const paidShown: number | null = isReturn
    ? 0
    : paidShownFor({
        isReturn,
        total: Number(invoice.total) || 0,
        effect: effectShown,
        storedPaid: stored ? stored.paid : null,
        fallbackPaid: round2(Number(invoice.paid_amount) || 0),
      });
  // من غير حساب خالص (بيع سريع باسم مكتوب) مفيش بلوك رصيد أصلًا، فمافيش «مدفوع» على المرتجع.
  if (!isReturn || hasParty) out.push({ label: t("المدفوع"), value: paidShown === null ? unavailable : money(paidShown) });
  /**
   * **الورق بيقول الزيادة في سطر الرصيد، مش في سطر جديد** (قرار الوالد ٢٩ ديسمبر ٢٠٢٦: «من غير سطر
   * جديد ومن غير رقم بيتغيّر») — `accountLines` بتحط «زيادة مدفوعة» جنب اسم الرصيد تحت. محاولة
   * إضافة سطر تاني هنا كانت بتكرر الرقم وتكسر عدد سطور الورقة.
   */
  /**
   * **الرقمين على الورق، كل واحد باسمه** (٢٤ ديسمبر ٢٠٢٦، قرار مينا).
   *
   * الرقم (١٨) صح — رصيد الحساب بعد الفاتورة — بس اسمه كان «الباقي»، فبيتلغبط مع «باقي الفاتورة»
   * اللي الشاشة بتقوله (٨). دلوقتي الورق بيطبع الاتنين: «الباقي من الفاتورة» (إجمالي الفاتورة ناقص
   * المدفوع) و«رصيد الحساب بعد الفاتورة» (اللي عليه فعلاً). الرقم ما اتغيّرش، الاسم اللي اتغيّر.
   */
  if (hasParty) {
    /**
     * **الباقي = الإجمالي − المدفوع** (٢٩ ديسمبر ٢٠٢٦، معادلة مينا بالحرف). كان بياخد
     * `stored.remaining`، وهو نفس مشكلة «الإجمالي»: رقم مخزّن ممكن يخالف السطور اللي فوقه. الرقم
     * المخزّن ما بيتغيّرش؛ الورق بيطبع العملية الحسابية اللي شايفها قدامه.
     */
    /**
     * **الورق يقرا نفس «الباقي» اللي الشاشة بتقراه** (٢٩ ديسمبر ٢٠٢٦): `bal.remaining` بقى بياخد
     * نصيب السندات غير المربوطة (التوزيع على الأقدم أولاً)، والحساب القديم هنا (الإجمالي − المدفوع)
     * ما كانش بيعرف عن السندات المربوطة أصلًا — فورقة فاتورة مدفوعة بسند كانت تطبع «باقي = الإجمالي»
     * والشاشة تقول مدفوعة. الرقم المخزّن ما بيتغيّرش؛ اللي بيتغيّر إن الورق يقرا من نفس المصدر.
     */
    /**
     * **«الباقي من الفاتورة» = إجمالي الفاتورة − المدفوع** (٣٠ ديسمبر ٢٠٢٦). الفرع اللي كان بيحسب
     * `grand − paid` كان بيطبع الحساب السابق + الفاتورة − المدفوع (١٬٥٠٠ بدل ١٬٠٠٠ على عميل عليه
     * سابق ٥٠٠). الترتيب: الحيّ ← المخزّن ← إجمالي الفاتورة − المدفوع.
     */
    // **الباقي بتاع الحساب هو المرجع** (حكم مينا، ٣٠ ديسمبر ٢٠٢٦): الورق بياخد نفس `remaining` اللي
    // القايمة والكشف بياخدوها.
    const remainingLive: number | null = bal
      ? round2(Math.max(Number(bal.remaining) || 0, 0))
      : stored
        ? round2(Number(stored.remaining) || 0)
        : null;
    /**
     * **«الباقي» على ورقة المرتجع = رصيد الحساب بعده، مش صفر** (٣٠ ديسمبر ٢٠٢٦، مقاس: ٧ تستات حمرا
     * في `return-slip` و`return-paper-effect` من قبل ١٫٩٫٤٦٥). المرتجع مالهوش «باقي» كدين في القايمة
     * (وده صح)، لكن الورق اللي بيخرج للعميل بيقول: سابق ١٥٠ · مرتجع ٩٥ · إجمالي ٥٥ · **باقي ٠** —
     * يعني بيقول للعميل حسابك صفر وهو لسه عليه ٥٥. الرقم الصح = السابق + أثر المرتجع.
     */
    const remainingShown = isReturn
      ? previousShown !== undefined && effectShown !== null
        ? Math.max(round2(Number(previousShown) + Number(effectShown)), 0)
        : 0
      : remainingShownFor({
          isReturn,
          effect: effectShown,
          remaining: remainingLive,
          storedRemaining: stored ? stored.remaining : null,
          total: Number(invoice.total) || 0,
          paid: paidShown ?? 0,
        });
    // **سطر «مسدَّد من حساب العميل»**: الجزء اللي غطّته سندات الطرف على الحساب — باسمه، عشان مايبقاش
    // على الورقة رقمين اسمهم «باقي».
    const coveredShown = coveredFromAccountFor({ isReturn, effect: effectShown, remaining: remainingLive });
    /**
     * **آخر سطر = رصيد الحساب النهاردة** (قرار مينا، ٣٠ ديسمبر ٢٠٢٦): الورق بيتقرا من العميل، و«بعد
     * الفاتورة ٥٬٥٠٠» على حساب مخالص بتخليه يفتكر إنه لسه عليه. الرقم ده = آخر سطر في كشف الحساب.
     */
    /**
     * **لو رصيد النهاردة مش معروف، السطر بيرجع لرقم «بعد المستند» باسمه الصح** (٣٠ ديسمبر ٢٠٢٦):
     * الرقم اللي معانا (`current`) هو «الرصيد بعد الفاتورة»، مش رصيد النهاردة — فبيتطبع باسمه هو،
     * بدل ما يتشال (المعلومة ما تضيعش) أو يتطبع باسم «الحالي» (اسم غلط).
     */
    const currentFromClosing = bal?.closing !== undefined && bal?.closing !== null ? round2(Number(bal.closing)) : undefined;
    const current = currentFromClosing ?? (bal?.current !== undefined && bal?.current !== null ? round2(Number(bal.current)) : stored?.current !== undefined && stored?.current !== null ? round2(Number(stored.current)) : undefined);
    // **الاسم بيتبع ناحية الفاتورة** (٣٠ ديسمبر ٢٠٢٦): على فاتورة شراء اللي سدّد هو المورد، فالسطر
    // كان بيقول «مسدَّد من حساب العميل» — طرف مش موجود على الورقة أصلًا.
    if (coveredShown > 0.004) out.push({ label: purchaseSide ? t("مسدَّد من حساب المورد") : t("مسدَّد من حساب العميل"), value: money(coveredShown) });
    out.push({ label: t("الباقي من الفاتورة"), value: money(remainingShown) });
    /**
     * **الزيادة المدفوعة تتقال جنب الرصيد** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
     *
     * «الباقي من الفاتورة» = الإجمالي − المدفوع بمعادلة مينا بالحرف، فبتطلع **سالبة** لما العميل
     * يدفع أكتر من إجمالي الفاتورة + الحساب السابق (مدفوع ١٦٠٠ على ١٠٠٠ وسابق ٥٠٠ ⇒ −١٠٠). الرقم
     * صادق وبيمثل رصيد دائن، وما بنقصّوش على صفر — بس اللي بيقرا الورقة لازم يعرف إن السالب ده
     * زيادة دفع مش دين. السطر اللي جنبه بيقولها بالكلمة، من غير سطر جديد ومن غير رقم بيتغيّر.
     */
    const overpaidShown =
      !isReturn && grand !== null && paidShown !== null ? round2(paidShown - grand) : 0;
    /**
     * **المرتجع: مفيش سطر «رصيد الحساب الحالي» لو هو نفسه «الباقي»** (٣٠ ديسمبر ٢٠٢٦). على المرتجع
     * «الباقي» هو رصيد الحساب بعده، فطبع الاتنين بنفس الرقم تكرار مينا رفضه من ٢٠ ديسمبر
     * («الإجمالي ١٢٥ = الباقي ١٢٥»). السطر بيتشال بس لما الرقمين متساويين — لو فيه حركة بعده بيختلفوا
     * وبيفضل مفيد.
     */
    const duplicateOnReturn = isReturn && currentFromClosing !== undefined && Math.abs(round2(Number(currentFromClosing)) - round2(remainingShown)) <= 0.004;
    // **مفيش رقم بلبس «الحالي» وهو مش معروف**: السطر بيتشال بدل ما يطبع رقم مستند أو «غير متاح».
    if (current !== undefined && !duplicateOnReturn) {
      const currentLabel = withSide(currentFromClosing !== undefined ? t("رصيد الحساب الحالي") : t("رصيد الحساب بعد الفاتورة"), current);
      out.push({
        label: overpaidShown > 0.004 ? `${currentLabel} · ${t("زيادة مدفوعة")} ${money(overpaidShown)}` : currentLabel,
        value: figure(current),
        strong: true,
      });
    } else if (overpaidShown > 0.004) {
      out.push({ label: `${t("رصيد الحساب الحالي")} · ${t("زيادة مدفوعة")} ${money(overpaidShown)}`, value: unavailable, strong: true });
    }
  } else {
    out.push({ label: t("الباقي"), value: money(isReturn ? 0 : remainingOf(invoice)), strong: true });
  }
  return out;
}

/**
 * The words the paper carries. Both papers - the A4 sheet and the thermal receipt - read this one
 * function, so the two can never say different things about the same invoice.
 *
 * The sheet is read by the other party, like the old program's: «عليكم» is what they owe on a sale,
 * and a purchase keeps the shop's own wording, exactly as the A4 purchase already did.
 */
export function paperSide(amount: number, purchaseSide: boolean): string {
  /**
   * **اتجاه واحد لكل المستندات** (٢٥ ديسمبر ٢٠٢٦، vc286 — طلب مينا).
   *
   * الورق كان بيلبس الاتجاه بكلمتين تانيين («عليكم/لكم» من ناحية العميل)، والشاشة والكشف بيلبسوه
   * («لنا/علينا» من ناحية المحل). النتيجة: مرتجع رصيده ‎-15 طلع على الورق «(لكم) 15» — يعني عكس
   * اللي الشاشة والكشف بيقولوه. القاعدة: **دالة واحدة** (`balanceSide`) للشاشة والكشف وكل مستند:
   * فاتورة بيع · مرتجع · سند قبض · سند صرف · فاتورة شراء.
   */
  return balanceSide(amount, purchaseSide);
}

/** مرتجع (بيع أو شراء): التأثير على الحساب مش إجمالي الفاتورة. */
function isReturnType(type: string): boolean {
  return type === "sale_return" || type === "purchase_return";
}

/**
 * الفوتر اللي بيتطبع تحت المستند. جملة «البضاعة المباعة لا تُرد ولا تُستبدل» على **إثبات رد** بتقول
 * عكس المستند نفسه، وبتقف قدام العميل في اللحظة اللي هو مستلم فيها فلوسه أو بضاعته (١٩ ديسمبر ٢٠٢٦).
 * على المرتجع بنطبع سطر الرد، وما بنطبعش فوتر البيع المخصص كمان — نفس الجملة ممكن تكون مكتوبة فيه.
 */
export function paperFooter(
  invoice: Invoice,
  settings: { invoice_footer?: string | null } | null | undefined,
  fallback: string,
): string {
  /**
   * **الصيغة حسب النوع** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٤): نفس السطر كان بيطلع على مرتجع **الشراء** كمان،
   * والمستند بيروح للمورد بيقول له «مش فاتورة بيع». النص بقى بيقول نوعه.
   */
  if (invoice.invoice_type === "purchase_return") return t("إثبات رد بضاعة للمورد — المستند ده مش فاتورة شراء");
  if (invoice.invoice_type === "sale_return") return t("إثبات رد بضاعة — المستند ده مش فاتورة بيع");
  /**
   * **«البضاعة المباعة لا تُرد ولا تُستبدل» ما بقتش افتراضية** (٢٣ ديسمبر ٢٠٢٦، ٣١٣): البرنامج نفسه
   * فيه مرتجع بيع وبيحسبه — ورقة بتقول عكس البرنامج بتعرّض التاجر لمشكلة مع عميله. النص بيطلع بس لو
   * التاجر كتبه في «تذييل الفاتورة» في الإعدادات.
   */
  return settings?.invoice_footer ?? fallback;
}

export function invoiceText(invoice: Invoice, settings: AppSettings | null, bal?: InvoiceBalance, note?: string): string {
  const items = invoice.invoice_items ?? [];
  /**
   * **سطر الصنف في واتساب بالعملة زي باقي الأرقام** (٢٥ ديسمبر ٢٠٢٦، المراجع: «1. صنف ن × 1 = 150»
   * بلا عملة، والإجماليات بعملة). الرسالة الواحدة لازم تقرا بنفس الشكل: كل مبلغ جنبه عملته.
   */
  const money = (n: number | string | null | undefined) => moneyWithCurrency(n, settings);
  const lines = items.map((it, i) => `${i + 1}. ${it.product_name}${Number(it.discount) > 0 ? ` (−${pctText(it.discount)}%)` : ""}${it.promo_name ? ` 🎁 ${it.promo_name}` : ""} × ${formatQty(it.qty)} = ${money(it.total)}`);
  const party = isPurchaseSide(invoice.invoice_type) ? t("المورد") : t("العميل");
  return (
    `${shopName(settings)}\n` +
    (settings?.phone || settings?.address ? `${[settings?.phone, settings?.address].filter(Boolean).join(" — ")}\n` : "") +
    `${invoiceTypeLabel(invoice)} ${t("رقم:")} ${fullDocNumber(invoice.number)}\n` +
    // **تحت الرقم: مجموع الكميات** (٢٥ ديسمبر ٢٠٢٦، vc281 — طلب مينا: «رقم مسلسل وتحت ورقم عدد الأصناف»).
    (totalQtyText(items) !== "—" ? `${t("الأصناف:")} ${totalQtyText(items)}\n` : "") +
    `${party}: ${invoice.party_name || t("نقدي")}\n` +
    `${t("التاريخ:")} ${formatDate(invoice.created_at)}\n` +
    `------------------------\n` +
    lines.join("\n") +
    `\n------------------------\n` +
    // «إجمالي البنود» زي الورق بالحرف: كان مكتوب «الإجمالي» وتحته «الإجمالي» تاني برقم مختلف،
    // والعميل بيقرا رقمين لنفس الكلمة (١٨ ديسمبر ٢٠٢٦).
    `${t("مجموع البنود:")} ${formatMoney(invoice.subtotal)}\n` +
    // نفس تنبيه الورق: البنود لو مجمعتش الإجمالي، الرسالة تقولها. العميل بيقرا بنود بتحمع رقم
    // وتحتها إجمالي تاني من غير تفسير (مراجعة ٣١).
    (() => {
      const diff = Math.round(((invoice.invoice_items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0) - (Number(invoice.subtotal) || 0)) * 100) / 100;
      if (Math.abs(diff) <= 0.01) return "";
      return `${diff < 0 ? t("البنود أقل من الإجمالي بـ") : t("البنود أكتر من الإجمالي بـ")} ${formatMoney(Math.abs(diff))} — ${t("راجعها")}\n`;
    })() +
    // سطر الخصم ما يظهرش لو صفر.
    (Number(invoice.discount) ? `${t("الخصم:")} ${formatMoney(invoice.discount)}\n` : "") +
    (promoSaved(items) > 0 ? `${t("وفّرت من عروض الكميات:")} ${formatMoney(promoSaved(items))}\n` : "") +
    invoiceExtras(invoice).map((e) => `${e.name}: ${formatMoney(e.amount)}\n`).join("") +
    (invoice.notes ? `${t("ملاحظات:")} ${invoice.notes}\n` : "") +
    accountLines(invoice, bal, (n) => `${formatMoney(n)}${settings?.currency ? ` ${settings.currency}` : ""}`.replace(/ $/, ""), balanceSide)
      .map((l) => `${l.label}: ${l.value}`)
      .join("\n") +
    // نفس سطر «الإجمالي» اللي على الورق بالحرف: الحساب السابق + تأثير الفاتورة. من غيره كان
    // المرتجع الكاش بيطلع للعميل «الإجمالي: 300» على واتساب و«−300» على الورق (مراجعة ٤٩).
    // سطر «الإجمالي» التاني اتشال: «الحساب الحالي» فوقه بيقول نفس الرقم، والرسالة كانت فيها
    // «الإجمالي» ٣ مرات على ٣ أرقام مختلفة (١٨ ديسمبر ٢٠٢٦).
    "" +
    (note ? `\n${note}` : "") +
    (() => {
      const foot = isReturnType(invoice.invoice_type)
        ? t("إثبات رد بضاعة — المستند ده مش فاتورة بيع")
        : settings?.invoice_footer || "";
      return foot ? `\n\n${foot}` : "";
    })()
  );
}

/**
 * An order as the message the customer reads on WhatsApp: the shop in bold on its own line, the
 * greeting, then each item on two lines - its name, and under it the quantity, the price he was
 * given and the line total - so nothing wraps mid-line on a phone. The total is bold on its own
 * line. Numbers are Latin digits with two decimals, like the invoice he sends.
 */
export function orderWhatsappText(order: Order, settings: AppSettings | null): string {
  const shop = shopName(settings);
  const cur = currencyOf(settings);
  const num2 = (n: number | string) => latinDigits((Number(n) || 0).toFixed(2));
  const money = (n: number | string) => `${num2(n)}${cur ? ` ${cur}` : ""}`;
  const qtyText = (n: number | string) => (Number(n) % 1 === 0 ? String(Number(n)) : num2(n));
  const items = order.items ?? [];
  const lines: string[] = [];
  items.forEach((it, i) => {
    const unit = it.unit ? ` ${it.unit}` : "";
    lines.push(`${i + 1}) ${it.product_name}`);
    lines.push(`${qtyText(it.qty)}${unit} × ${num2(it.price)} = ${money(it.total)}`);
  });
  const total = items.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
  return [
    `*${shop}*`,
    `${t("أهلاً")} ${order.customer_name || t("عميلنا العزيز")}، ${t("ده طلبك")}${order.number ? ` (${t("طلبية")} ${invoiceNo(order.number)})` : ""}:`,
    "",
    ...lines,
    "",
    `*${t("الإجمالي:")} ${money(total)}*`,
    t("لو تمام رد بـ «تأكيد» أو ابعتلنا أي تعديل تحبه."),
  ].join("\n");
}

const PRINT_CSS = `
  /* text-size-adjust: a phone's WebView inflates text inside a wide off-screen block, and a document
     drawn bigger than the sheet overflows it. The sheet is the paper; the text follows it. */
  *{box-sizing:border-box;-webkit-text-size-adjust:100%;text-size-adjust:100%} body{font-family:"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif;margin:0;padding:16px;color:#1f2d2d;background:#fff}
  .doc{max-width:720px;margin:0 auto}
  .head{text-align:center;border-bottom:2px solid #1d7471;padding-bottom:10px;margin-bottom:10px}
  .head h2{margin:0;color:#1d7471;font-family:"Cairo",sans-serif}
  .muted{color:#5d6b6b;margin:3px 0;font-size:13px}
  table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}
  th{background:#1d7471;color:#fff;padding:6px;border:1px solid #d9dede}
  td{padding:6px;border:1px solid #d9dede;text-align:center}
  td.name{text-align:start}
  .sum p{margin:4px 0;font-size:14px}
  .foot{margin-top:20px;text-align:center;color:#6b7777;font-size:12px}
`;

/** His chosen text and logo size, applied after the base sheet styles so they win. */
function sizeCss(): string {
  const t = textScale();
  const l = logoScale();
  return `<style>
  .inv2{font-size:${Math.round(13 * t)}px}
  .inv2 table{font-size:${Math.round(13 * t)}px}
  .inv2 .note{font-size:${Math.round(11 * t)}px}
  .inv2 .ft{font-size:${Math.round(12 * t)}px}
  .inv2 .hd img{max-height:${Math.round(44 * l)}px;max-width:${Math.round(140 * l)}px}
  .rc{font-size:${Math.round(12 * t)}px}
  .rc .id .logo{max-height:${Math.round(44 * l)}px;max-width:${Math.round(40 * l)}mm}
</style>`;
}

const A4_INVOICE_CSS = `<style>
  .inv2{font-size:13px;color:#000}
  .inv2 table{margin:0;font-size:13px}
  .inv2 .hd{display:grid;grid-template-columns:1fr 1fr 1fr;row-gap:10px;font-weight:700;padding:4px 2px 12px;border-bottom:1px solid #000;margin-bottom:14px}
  .inv2 .hd .c{text-align:center}.inv2 .hd .l{text-align:end;overflow-wrap:anywhere}
  /* سطر المندوب: أصغر من اسم الشركة، تحتيه في نفس العمود. */
  .inv2 .hd .rep{font-weight:600;font-size:11px;color:#222}
  .inv2 .hd img{max-height:44px;max-width:140px;vertical-align:middle}
  .inv2 table.items th{background:#f1f1f1;color:#000;border:1px solid #bbb;padding:6px;font-weight:600}
  .inv2 table.items td{border:1px solid #bbb;padding:6px;text-align:center;white-space:nowrap}
  .inv2 table.items td.name{text-align:start;white-space:normal}
  .inv2 table.items tr.tot td{background:#f1f1f1;font-weight:700}
  /* A row belongs to one page: the account block used to be cut in half by the page break. */
  .inv2 table.items tr,.inv2 table.acc tr{break-inside:avoid;page-break-inside:avoid}
  .inv2 table.acc{break-inside:avoid;page-break-inside:avoid}
  .inv2 .ft{break-inside:avoid;page-break-inside:avoid}
  /* The column headings follow the items onto the next sheet. */
  .inv2 table.items thead{display:table-header-group}
  .inv2 .hd{break-inside:avoid;break-after:avoid;page-break-after:avoid}
  /* The header sits in a table head, so it comes back at the top of every sheet. */
  .inv2 table.sheet{margin:0;border-collapse:collapse;table-layout:auto;width:100%}
  .inv2 table.sheet>thead>tr>td,.inv2 table.sheet>tbody>tr>td{border:0;padding:0;background:none;text-align:start;white-space:normal;font-size:inherit}
  .inv2 .tail{break-inside:avoid;page-break-inside:avoid}
  .inv2 .note{display:block;font-size:11px;color:#555}
  /* بلوك الحساب جدول بعرض محتواه ومحاذي لليمين: قبل كده كان ممدود على الورقة كلها،
     فكان بيطلع مستطيل فاضي على شماله والخط التقيل بيعدّي بره البلوك. */
  .inv2 table.acc{margin-top:0;width:auto;margin-inline-start:auto;border-collapse:collapse;border-top:1px solid #000}
  .inv2 table.acc td{border:0;border-bottom:1px solid #ddd;padding:7px 8px;text-align:start}
  .inv2 table.acc td.k{width:230px;text-align:start;border-inline-start:0}
  .inv2 table.acc td.v{width:120px;text-align:center;font-weight:700;border-inline-start:1px solid #bbb}
  .inv2 table.acc tr.hl td{font-weight:800;border-top:2px solid #000}
  /* الأخضر في المحاسبة معناه «اتسدد»، والورقة بتتكلم عن فلوس على العميل: اللون هنا بيكدب. */
  .inv2 .z,.rci .z{color:#666;font-weight:400}
  .inv2 .ft{border-top:1px solid #000;margin-top:0;padding:8px 8px 4px;font-size:12px;text-align:start}
</style>`;

/**
 * سطر المندوب على A4: **تحت اسم الشركة في الترويسة** (٢٤ ديسمبر ٢٠٢٦، عيب ٢٥٤). كان تحت التذييل،
 * فكان بيبان كأنه آخر سطر في الورقة بعيد عن هوية المحل.
 */
function a4RepLine(settings: AppSettings | null | undefined): string {
  const who = repIdentity(settings);
  return [who.name ? escapeHtml(who.name) : "", who.phone ? pnum(escapeHtml(who.phone)) : ""].filter(Boolean).join(" ");
}

/** A4 layout: header row, bordered items table with a totals row, then the account block. */
function invoiceHtmlA4(invoice: Invoice, items: InvoiceItem[], settings: AppSettings | null, balIn?: InvoiceBalance, note?: string): string {
  // The account block shows for every invoice with a customer/supplier, cash ones too.
  // A customer typed on the invoice has an account too (it starts at zero), so his balance block
  // belongs on the paper exactly like a saved customer's.
  const bal = invoice.party_id || String(invoice.party_name ?? "").trim() ? balIn : undefined;
  // Latin digits on the A4 print, whatever the app language.
  // الورق بيمشي بنفس قواعد الشاشة: كل مبلغ بوحدة، والكمية عدد مش فلوس.
  const cur = currencyOf(settings);
  // الرقم معزول LTR جوّه سطر عربي: الإشارة السالبة كانت بتطلع على الناحية الغلط («1,234.50-»)
  // على A4 بينما كل مبلغ على الحراري معزول. نفس القاعدة على الورقتين.
  const money = (n: number | string | null | undefined) => {
    const v = Number(n) || 0;
    const txt = pnum(`${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}${cur ? ` ${cur}` : ""}`);
    // الصفر محايد: مفيش فلوس تتحرك، فمفيش لون ولا خط عريض يشد العين.
    return Math.abs(v) < 0.004 ? `<span class="z">${txt}</span>` : txt;
  };
  const qtyText = (n: number | string | null | undefined) => qtyPaper(n);
  // الخانة اللي مش موجودة على الورق تتطبع «—» مش فاضية ومش صفر: صفر معناها رقم حقيقي (بند هدية
  // سعره صفر)، والخانة الفاضية بتقرا كخطأ في الطباعة. (مين، ١٧ ديسمبر ٢٠٢٦)
  const blank = (n: number | string | null | undefined) => n === null || n === undefined || n === "";
  const qtyCell = (n: number | string | null | undefined) => (blank(n) ? "—" : qtyText(n));
  const moneyCell = (n: number | string | null | undefined) => (blank(n) ? "—" : money(n));
  const p2 = (n: number) => String(n).padStart(2, "0");
  // نفس صيغة التاريخ اللي على الشاشة: 14/12/2026 04:55 ص
  const stamp = (d: Date) => formatDateTime(d.toISOString());
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";
  // **سطر الإجمالي لازم يكون له اسم** (٢٧١، ٢٣ ديسمبر ٢٠٢٦): كان خانتين فاضيتين وبعدهم كمية وسعر
  // «—» وإجمالي — فاللي بيستلم الورقة بيقراه صنف تاني بلا اسم (والمراجع قراه كده بالحرف: «كل صنف
  // مرتين»). دلوقتي بيكتب «إجمالي البنود» زي الحراري بالحرف.
  const rows = items
    .map(
      (it, i) =>
        `<tr><td>${i + 1}</td><td class="name">${escapeHtml((it.product_name ?? "").trim() || "—")}${Number(it.discount) > 0 ? ` <span class="note">(−${pctText(it.discount)}%)</span>` : ""}${it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : ""}</td><td>${qtyCell(it.qty)}${it.unit ? ` ${escapeHtml(it.unit)}` : ""}</td><td>${moneyCell(it.price)}</td><td>${moneyCell(it.total)}</td></tr>`,
    )
    .join("");
  const qtyTotal = totalQtyText(items);
  /**
   * **الوحدة مع الإجمالي، مرة واحدة** (٢٣ ديسمبر ٢٠٢٦، ٣١٣، مينا: «الرقم ٣ تحت الكمية والشرطة تحت
   * السعر — العميل بيقراها ٣ إيه؟»). لو كل البنود نفس الوحدة بتتكتب جنب الرقم، ولو مختلفة تفضل
   * الأرقام بس، وخانة السعر في سطر الإجمالي بتفضل فاضية بدل الشرطة.
   */
  const unitsInItems = [...new Set(items.map((it) => (it.unit ?? "").trim()).filter(Boolean))];
  const totalUnit = unitsInItems.length === 1 ? unitsInItems[0] : "";
  const itemsTotal = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
  // **الرقم الضريبي اتشال من الورق** (قرار مينا، ١٩ ديسمبر ٢٠٢٦): الحقل اتشال من الإعدادات
  // والضريبة نفسها اتشالت من الفواتير — رقم ضريبي على ورقة مالهاش ضريبة لبس. أي قيمة قديمة
  // متسجلة على الجهاز مش بتتطبع خلاص.
  const row = (k: string, v: string, hl = false) => `<tr${hl ? ' class="hl"' : ""}><td class="k">${k}</td><td class="v">${v}</td></tr>`;
  const extras = invoiceExtras(invoice);
  const promo = promoSaved(items);
  const previous = bal?.previous ?? 0;
  // المرتجع الكاش: الورقة بتحسب نفس اللي الشاشة بتحسبه. قبل كده كانت بتطرح إجمالي المرتجع كله،
  // فسطر «الإجمالي» كان يطلع أقل من «الحساب الحالي» اللي تحته بنفس قيمة الكاش اللي رجع.
  const invoiceEffect = isReturn ? returnAccountEffect(invoice) : Number(invoice.total);
  const day = new Date(invoice.created_at);
  const iso = formatDate(invoice.created_at);
  // The order Mena asked for: total, paid, previous account, what is left. «الباقي» is the account
  // after this invoice when the party has one, and the unpaid part of the invoice when it does not.
  const left = bal ? bal.current : isReturn ? 0 : remainingOf(invoice);
  // الورق بيطبع مجموع البنود من السطور، والإجمالي من الفاتورة. لو الاتنين اختلفوا (فاتورة اتعدّلت أو
  // اتستوردت) الورقة كانت بتطبع رقمين مختلفين من غير تفسير — دلوقتي بتطبع الفرق وتقول راجعها.
  const linesDiff = Math.round((itemsTotal - (Number(invoice.subtotal) || 0)) * 100) / 100;
  const showLinesDiff = Math.abs(linesDiff) > 0.01;
  const acc = [
    /**
     * **«إجمالي البنود» مرة واحدة** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٦): السطر كان بيتطبع آخر جدول الأصناف
     * وكمان أول بلوك الحساب. بلوك الحساب بقى يبدأ بالحساب السابق، والسطر فضل في مكانه في الجدول.
     * (فرق البنود بيفضل — ده تفسير مش تكرار.)
     */
    showLinesDiff ? row(t("إجمالي البنود"), money(invoice.subtotal)) : "",
    // الفرق بيتكتب كلام مش إشارة: «−70» في ورقة عربية بتتقرا «70-» ومحدش يعرف مين أنقص من مين.
    showLinesDiff
      ? row(
          t("فرق في الفاتورة"),
          `${linesDiff < 0 ? t("البنود أقل من الإجمالي بـ") : t("البنود أكتر من الإجمالي بـ")} ${money(Math.abs(linesDiff))} — ${t("راجعها")}`,
        )
      : "",
    Number(invoice.discount) > 0 ? row(t("الخصم"), pnum(`− ${money(invoice.discount)}`)) : "",
    promo > 0 ? row(t("وفّرت من عروض الكميات"), money(promo)) : "",
    ...extras.map((e) => row(escapeHtml(e.name), money(e.amount))),
    ...accountLines(invoice, bal, money, paperSide).flatMap((l) => {
      // Zero on the paper is neutral too: nothing is owed, so nothing is highlighted.
      // سطر «الإجمالي» (السابق + الفاتورة) اتشال: نفس رقم «الحساب الحالي» اللي تحته.
      return [row(l.label, l.value, !!l.strong && Math.abs(left) >= 0.004)];
    }),
  ].join("");
  return `${A4_INVOICE_CSS}${sizeCss()}<div class="doc inv2" dir="${getDir()}" lang="${getLang()}">
    <table class="sheet"><thead><tr><td><div class="hd">
      <div>${purchaseSide ? t("المورد") : t("العميل")}: ${escapeHtml(invoice.party_name || t("نقدي"))}</div>
      <div class="c">${invoiceTypeLabel(invoice)}</div>
      <div class="l">${logoImg(settings) ? `<img src="${escapeHtml(logoSrc(settings?.logo_path) ?? "")}" alt="" crossorigin="anonymous" /> ` : ""}${storeNameHtml(settings)}</div>
      <div>${invoice.number ? `${t("الرقم:")} ${escapeHtml(fullDocNumber(invoice.number))}` : ""}${
        qtyTotal && qtyTotal !== "—" ? `<div style="font-weight:700">${t("الأصناف:")} ${escapeHtml(qtyTotal)}</div>` : ""
      }</div>
      <div class="c">${iso}</div>
      <div class="l rep">${a4RepLine(settings)}</div>
    </div></td></tr></thead><tbody><tr><td>
    <table class="items"><thead><tr><th style="width:36px">${t("م")}</th><th>${t("الصنف")}</th><th style="width:90px">${t("الكمية")}</th><th style="width:90px">${t("السعر")}</th><th style="width:100px">${t("الإجمالي")}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${t("لا توجد بنود")}</td></tr>`}
    <tr class="tot"><td></td><td class="name">${t("إجمالي البنود")}</td><td>${qtyTotal}${totalUnit ? ` ${escapeHtml(totalUnit)}` : ""}</td><td></td><td>${money(itemsTotal)}</td></tr></tbody></table>
    <div class="tail"><table class="acc"><tbody>${acc}</tbody></table>
    <div class="ft">${invoice.notes ? `<div>${t("ملاحظات:")} ${escapeHtml(invoice.notes)}</div>` : ""}<div>${escapeHtml(paperFooter(invoice, settings, ""))}</div>${note ? `<div style="font-weight:700;margin-top:4px">${escapeHtml(note)}</div>` : ""}<div style="font-size:11px;color:#444;margin-top:4px">${pstamp(day)}</div></div></div>
    </td></tr></tbody></table>
  </div>`;
}

const RECEIPT_TABLE_CSS = `<style>
  /* Boxed table, like the shop's old program: nothing floats, every value sits in a cell. */
  .rc{font-size:12px;line-height:1.3;color:#000;padding:0;margin:0;-webkit-text-size-adjust:100%;text-size-adjust:100%}
  .rc .id{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 3px 4px}
  .rc .id .logo{max-height:44px;max-width:40mm}
  .rc .who{text-align:start;min-width:0}
  /* **اسم الشركة أصغر من باقي الترويسة** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٥): كان 15px/800 — أكبر من «فاتورة آجل» والرقم والتاريخ. */
  .rc .store{font-size:12px;font-weight:700;line-height:1.2;overflow-wrap:anywhere}
  .rc .sub{font-size:11px;margin-top:1px}
  .rc .title{border:1px solid #000;text-align:center;font-size:13px;font-weight:700;padding:4px 3px}
  .rc .kv{display:flex;border:1px solid #000;margin-top:-1px}
  .rc .kv .k{flex:1;padding:3px 5px;text-align:start;white-space:nowrap}
  .rc .kv .v{width:46%;padding:3px 5px;text-align:center;border-inline-start:1px solid #000;word-break:break-word;overflow-wrap:anywhere}
  .rc table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:-1px}
  .rc th,.rc td{border:1px solid #000;padding:3px 2px;font-size:12px;vertical-align:middle;overflow-wrap:anywhere}
  .rc th{font-weight:700;text-align:center;background:#fff;color:#000;white-space:nowrap}
  .rc td{text-align:center}
  .rc td.name{text-align:start;font-weight:600;word-break:break-word}
  .rc td.money{text-align:right;font-weight:700;white-space:nowrap}
  .rc tr.tot td{font-weight:800}
  .rc .note{display:block;font-size:10px;font-weight:400;white-space:normal}
  .rc .acc{margin-top:-1px}
  .rc .kv .v.money{text-align:right;font-weight:700}
  .rc .acc .k,.rc .acc .v{font-weight:700}
  .rc tr.grp td{font-weight:800;text-align:start;background:#fff}
  .rc tr.grp .note{display:block;font-size:10px;font-weight:400}
  .rc .bkt{width:100%;table-layout:fixed;border-collapse:collapse;margin:0}
  .rc .bkt td{border:0;border-inline-start:1px solid #000;padding:2px 1px;font-size:11px;font-weight:700;text-align:center;line-height:1.15}
  .rc .bkt td:first-child{border-inline-start:0}
  .rc .bkt .note{display:block;font-size:9px;font-weight:400;white-space:nowrap}
  .rc .ft{margin-top:4px;padding:0 3px;font-size:11.5px;text-align:start}
  .rc .notes{padding:2px 3px 0;font-size:11px}
  /* تحذير مطبوع: مستطيل متصل بالعنوان، عريض، وما ينفعش يتقري كسطر عادي. */
  .rc .warn{border:1px solid #000;border-top:0;padding:3px 4px;font-size:11px;font-weight:700;text-align:start;line-height:1.25}
  .rc.narrow .warn{font-size:10px;padding:2px 3px}
  /* ٥٨ مم: الورقة ١٨١ بكسل بس. الخط ينزل درجة والهوامش تضيق، والأرقام تفضل كاملة. */
  .rc.narrow th,.rc.narrow td{font-size:11px;padding:2px 1px}
  .rc.narrow .bkt td{font-size:9px;padding:1px}
  .rc.narrow .note{font-size:9px}
  .rc.narrow .kv .k,.rc.narrow .kv .v{font-size:11px;padding:2px 3px}
  /* **رأس العمود بيلتف بدل ما يتقطع** (٢٣ ديسمبر ٢٠٢٦): «القيمة (ج.م)» في خانة ٤٢px مع nowrap
     كانت بتطلع «القيمة (ج» — نص مقطوع في رأس العمود. على ٥٨ مم بس؛ على ٨٠ مم بيدخل. */
  .rc.narrow th{white-space:normal;overflow-wrap:anywhere}
  /* اسم الصنف الطويل بيلتف على سطرين بدل ما يتقطع في نصه. */
  .rc.narrow td.name{white-space:normal;word-break:break-word;overflow-wrap:anywhere}
  /* **السطر ما ينقسمش بين ورقتين** (٢٣ ديسمبر ٢٠٢٦): كشف الحساب على A4 كان بيقسم السطر نصين،
     وسطر التاريخ بيطلع لوحده في أول ورقة تانية. الفاتورة كان عندها الحماية دي، والكشف لأ. */
  .rc tr{break-inside:avoid;page-break-inside:avoid}
  /* المستند كله بيلف في صف واحد في table.sheet، فالصف ده لازم يسمح بالقطع وإلا الحماية اللي تحته
     بتتلغي. الصفوف الداخلية (كشف الحساب، تقرير المخزون) هي اللي ما تنقسمش. */
  .rc table.sheet>tbody>tr{break-inside:auto;page-break-inside:auto}
  .rc table.items>tbody>tr,.rc table.items>tbody>tr>td{break-inside:avoid;page-break-inside:avoid}
  .rc .note{break-inside:avoid;page-break-inside:avoid}
  .rc table.acc{break-inside:avoid;page-break-inside:avoid}
  .rc .ft{break-inside:avoid;page-break-inside:avoid}
  /* **تقرير ٥٨ مم: مفيش عمودين** — الهيدر والتاريخ والبيانات كل واحد على سطر بعرض الورقة. */
  .rc.narrow .id{display:block;padding:0 2px 3px}
  .rc.narrow .id .logo{display:block;margin:0 auto 3px;max-width:100%}
  .rc.narrow .store,.rc.narrow .sub{overflow-wrap:anywhere;word-break:break-word}
  .rc.narrow .title{white-space:normal;overflow-wrap:anywhere}
  .rc.narrow .kv{display:block}
  .rc.narrow .kv .k{white-space:normal;width:auto}
  .rc.narrow .kv .v{width:auto;border-inline-start:0;border-top:1px solid #000;text-align:end}
  .rc.narrow table.report tr.n td{border-bottom:0}
  .rc.narrow table.report tr.q td{border-top:0;text-align:end;font-weight:700;padding:1px 4px 3px}
  /* رأس المستند بيتكرر أعلى كل ورقة: المستند كله بيلف في جدول، والـthead بيطبع في كل صفحة. */
  .rc table.sheet{margin:0;border-collapse:collapse;table-layout:auto;width:100%}
  .rc table.sheet>thead>tr>td,.rc table.sheet>tbody>tr>td{border:0;padding:0;background:none;text-align:start;white-space:normal;font-size:inherit}
  .rc table.sheet>thead{display:table-header-group}
  /* رأس أي جدول جوه المستند بيتكرر كمان: «كشف كل العملاء والموردين» أعمدة اسمه/رصيده لازم تفضل
     فوق كل صفحة، مش في الأولى بس. */
  .rc table>thead{display:table-header-group}
</style>`;

/**
 * One sheet for every printed page, whatever the document is: identity line, bordered title box,
 * bordered label/value boxes, then the document's own body and the salesperson's line at the foot.
 * The receipt, the report, the statement and the rest all wear this, so a shop that prints them all
 * reads one program instead of four.
 */
export interface DocIdentity {
  storeName: string;
  contact: string;
  logoUrl: string | null;
  footer: string;
  /** اسم ورقم المندوب — بيتطبعوا تحت اسم الشركة في الترويسة، مش في التذييل (عيب ٢٥٤). */
  rep: string;
}

function identityOf(settings: AppSettings | null | undefined, storeName?: string | null): DocIdentity {
  /**
   * **الاسم والرقم من أول فتح** (٢٤ ديسمبر ٢٠٢٦): اللي اتكتب في شاشة أول فتح بيتحفظ على الجهاز بس،
   * فمينفعش يتبعت للإعدادات على السيرفر. الورق بياخده من الجهاز لما الإعدادات تبقى فاضية — الاسم
   * بيطلع على الفاتورة والسند، والبيانات نفسها ما بتخرجش من الموبايل.
   */
  const identity = firstOpenIdentity();
  const repName = settings?.rep_name || identity?.name || "";
  const repPhone = settings?.rep_phone || identity?.phone || "";
  return {
    storeName: shopName(settings) || storeName || "",
    contact: [settings?.phone, settings?.address].filter(Boolean).join(" — "),
    logoUrl: logoSrc(settings?.logo_path),
    // سطر المندوب انتقل للترويسة تحت اسم الشركة: كان في التذييل، والكشف المجمّع كان بيطلع
    // «تجربة 01000000000» في آخر ورقة كأنه اسم المحل (٢٤ ديسمبر ٢٠٢٦).
    footer: "",
    rep: [repName, repPhone].filter(Boolean).join(" "),
  };
}

/** هوية أول فتح من مخزن الجهاز — `null` لو لسه ما اتكتبتش أو المخزن مش متاح. */
function firstOpenIdentity(): { name: string; phone: string } | null {
  try {
    const userId = storedUserId();
    return userId ? readFirstOpen(userId) : null;
  } catch {
    return null;
  }
}

/**
 * اسم ورقم اللي بيطبع على **الفاتورة**: الإعدادات الأول، وبعدها اللي اتكتب في شاشة أول فتح (على
 * الجهاز بس). الفاتورة كانت بتقرا `settings.rep_name` على طول، فالاسم اللي اتكتب أول مرة ما كانش
 * بيوصل للفاتورة — السندات وكشوف الحساب كانوا بياخدوه من `identityOf`، والفاتورة لأ (٢٤ ديسمبر ٢٠٢٦).
 */
function repIdentity(settings: AppSettings | null | undefined): { name: string; phone: string } {
  const identity = firstOpenIdentity();
  return { name: settings?.rep_name || identity?.name || "", phone: settings?.rep_phone || identity?.phone || "" };
}

/** Printed money, dates and stamps: Latin digits like the invoice, whatever the app language. */
/**
 * **«−0» مش رقم على الورق** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع): `(-0.001).toLocaleString("en-US", …)`
 * بترجّع `"-0"`، وطبع «رصيد افتتاحي −0» على كشف بيروح للمدير. أي قيمة بتقرّب لصفر بتتطبع `0`.
 */
const pmoney = (n: number | string | null | undefined) => {
  const v = Number(n) || 0;
  const out = (Math.abs(v) < 0.005 ? 0 : v).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return out === "-0" ? "0" : out;
};
const p2 = (n: number) => String(n).padStart(2, "0");
// الورق بيطبع التاريخ زي الشاشة: 18/12/2026 (و18/12/2026 11:01 ص لو محتاج وقت)، مش ISO.
// رقم على الورق لازم يتقري زي نفس الرقم في البرنامج.
const pdate = (value: string | Date) =>
  formatDate(value instanceof Date ? value.toISOString() : value);
const pstamp = (value: string | Date = new Date()) => {
  // **«ص» ما تنزلش لوحدها على الورق** (٢٣ ديسمبر ٢٠٢٦): في خانة ضيقة على ٥٨ مم كان التاريخ بيتقسم
  // «02:10» في سطر و«ص» في سطر تاني. المسافة قبل ص/م بقت غير قابلة للكسر — على الورق بس.
  const stamp = formatDateTime(value instanceof Date ? value.toISOString() : value).replace(/ ([صم])$/, "\u00A0$1");
  return `<span style="direction:ltr;unicode-bidi:isolate">${stamp}</span>`;
};

/** A number in an LTR isolate: a sign stays on its own side of the digits inside a right-to-left line. */
const pnum = (v: string) => `<span style="direction:ltr;unicode-bidi:isolate">${v}</span>`;

const kvRow = (k: string, v: string) => `<div class="kv"><div class="k">${k}</div><div class="v">${v}</div></div>`;

/**
 * اسم المحل على الورق.
 *
 * **التحذير مش بيتطبع على ورق العميل** (٢٥ ديسمبر ٢٠٢٦، القياس: كشف العميل طلع فوقه «اسم المحل غير
 * مسجّل — سجّله من الإعدادات»). ده كلام لصاحب المحل، مش للمستلم — الورقة اللي بتوصل لعميل ما ينفعش
 * يكون فيها ملاحظة داخلية. الورقة بتطلع بترويسة فاضية، والتنبيه بيظهر **على الشاشة** بس.
 */
export function storeNameHtml(settings: { store_name?: string | null } | null | undefined): string {
  return escapeHtml(shopName(settings) ?? "");
}

function docHead(id: DocIdentity, title: string, meta: Array<[string, string]> = []): string {
  const logo = id.logoUrl ? `<img class="logo" src="${escapeHtml(id.logoUrl)}" alt="" crossorigin="anonymous" />` : "";
  const rep = id.rep
    ? `<div class="sub rep">${id.rep.split(" ").filter(Boolean).map((part) => (/^[\d+\-\s]+$/.test(part) ? pnum(escapeHtml(part)) : escapeHtml(part))).join(" ")}</div>`
    : "";
  return `<div class="id"><div class="who"><div class="store">${id.storeName ? escapeHtml(id.storeName) : storeNameHtml(null)}</div>${id.contact ? `<div class="sub">${id.contact.split(" — ").map((part) => pnum(escapeHtml(part))).join(" — ")}</div>` : ""}${rep}</div>${logo}</div>
    <div class="title">${title}</div>
    ${meta.map(([k, v]) => kvRow(k, v)).join("")}`;
}

/**
 * تحذيرات الشاشة بتروح مع الورق.
 *
 * شاشة المخزون بتقول «٧ أصناف بكمية من غير سعر شراء — قيمتهم مش محسوبة في الرقم ده»، والورق كان
 * بيطبع «الإجمالي» لوحده: ورقة بتتبعت للمحاسب برقم ناقص من غير حرف بيقول كده. نفس الحكاية في
 * التحصيلات (أرقام من نسخة محفوظة) وكشف الحسابات (قوايم الأطراف مش على الجهاز).
 *
 * القاعدة: أي مستند بيطبع رقم، بياخد تحذيرات الشاشة اللي طلّعته معاه — ورق، PDF، واتساب، إكسل.
 */
const docNotes = (notes?: string[] | undefined): string =>
  notes && notes.length > 0 ? notes.map((n) => `<div class="warn">⚠ ${escapeHtml(n)}</div>`).join("") : "";

/** نفس التحذيرات في نص واتساب/إكسل، بنفس الكلمات اللي على الشاشة. */
export const notesText = (notes?: string[] | undefined): string =>
  // **بلا رمز تعبيري في نص بيتشير**: «⚠» كان بيوصل للمستلم على واتساب كبايت بديل (�) على بعض
  // الأجهزة (٢٣ ديسمبر ٢٠٢٦). كلمة «تنبيه:» بتوصل زي ما هي في أي ترميز.
  notes && notes.length > 0 ? `\n${notes.map((n) => `${t("تنبيه")}: ${n}`).join("\n")}` : "";

const docFoot = (id: DocIdentity, extra?: string | null) => {
  const line = [id.footer ? escapeHtml(id.footer) : "", extra ? escapeHtml(extra) : ""].filter(Boolean).join(" — ");
  return line ? `<div class="ft">${line}</div>` : "";
};

export interface DocCol {
  label: string;
  width?: number;
  kind?: "name" | "money";
}

/** The bordered table every document body uses: header row, bordered rows, optional totals row. */
function docTable(cols: DocCol[], rows: string[][], totals?: string[], empty?: string): string {
  const cell = (c: string, i: number, tag: "td" | "th") => {
    const kind = tag === "td" && cols[i]?.kind ? ` class="${cols[i].kind}"` : "";
    const width = tag === "th" && cols[i]?.width ? ` style="width:${cols[i].width}px"` : "";
    const body = tag === "td" && cols[i]?.kind === "money" && c ? pnum(c) : c;
    return `<${tag}${kind}${width}>${body}</${tag}>`;
  };
  const head = cols.map((c, i) => cell(c.label, i, "th")).join("");
  const body = rows.length ? rows.map((r) => `<tr>${r.map((c, i) => cell(c, i, "td")).join("")}</tr>`).join("") : `<tr><td colspan="${cols.length}">${empty ?? t("لا توجد بيانات")}</td></tr>`;
  const foot = totals ? `<tr class="tot">${totals.map((c, i) => cell(c, i, "td")).join("")}</tr>` : "";
  // **الكلاس مهم للترقيم**: قاطع الصفحات بيدوّر على `table.items tbody tr` و`table.acc tbody tr`
  // عشان يقطع بين الصفوف. الجدول ده كان بلا كلاس، فكشف ٣٠٠ حركة كان بيتقطع بارتفاع ثابت — الصف
  // ينقسم نصين وآخر ورقة تطلع ٨٩px من ٨٧٩ (١٨ ديسمبر ٢٠٢٦). `items` كفاية: المُحدِّد بيشمل الاتنين.
  return `<table class="items"><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table>`;
}

/** ٥٨ مم = ١٨١ بكسل: الأعمدة الثابتة بتاكل الورقة كلها، فالخط بينزل درجة والهوامش بتضيق. */
const narrowPaper = () => getPaper() === "thermal58";
/** Column width that follows the paper, like the receipt's own `narrow ? {...} : {...}`. */
const colWidth = (wide: number, narrow: number) => (narrowPaper() ? narrow : wide);

/**
 * A printed sheet: the identity block (store, title, date/account boxes) in a real table head, so it
 * repeats at the top of every page on A4, and the rest of the document in the body.
 *
 * كشف حساب من ٣ ورقات كان بيطلع الورقة التانية والتالتة بأعمدة من غير اسم المتجر ولا اسم العميل
 * (٢٣ ديسمبر ٢٠٢٦). نفس حل الفاتورة: `thead` بيتطبع أعلى كل صفحة. المستندات اللي مفيهاش جدول
 * (سند قصير) بتفضل زي ما هي.
 */
const docShell = (inner: string) => {
  const at = inner.indexOf("<table");
  const head = at > 0 ? inner.slice(0, at) : "";
  const body = at > 0 ? inner.slice(at) : inner;
  const wrapped = head
    ? `<table class="sheet"><thead><tr><td>${head}</td></tr></thead><tbody><tr><td>${body}</td></tr></tbody></table>`
    : body;
  return `${RECEIPT_TABLE_CSS}<div class="doc rc${narrowPaper() ? " narrow" : ""}" dir="${getDir()}" lang="${getLang()}">${wrapped}</div>`;
};

/**
 * Thermal receipt, drawn as the boxed table the shop already reads: identity on one line, a title
 * box, three label/value boxes, the item table with its own totals row, the account block, and the
 * salesperson's line at the foot with no border.
 *
 * An 80mm roll prints 72mm, which is 272 CSS pixels at 96dpi. The five columns keep their cells and
 * their borders, and the money column is right-aligned inside its cell so the numbers line up down
 * the page. Latin digits, like the A4 invoice.
 */
function invoiceHtmlThermal(
  invoice: Invoice,
  items: InvoiceItem[],
  settings: AppSettings | null,
  balIn?: InvoiceBalance,
  paper: Paper = "thermal80",
  note?: string,
  /** A sheet of a longer invoice: its own rows, the page line, and the totals on the last sheet only. */
  /**
   * **إجماليات الفاتورة كلها على كل ورقة** (٢٩ ديسمبر ٢٠٢٦): بلوك الحساب بيتطبع على الورقة الأخيرة
   * بس، وكان بيحسب «وفّرت من عروض الكميات» من **صفوفها هي** (`items` = آخر ٣٥ سطر) — ففاتورة
   * ٦٠ سطر فيها عروض في أولها كانت تطبع جزء من التوفير أو ما تطبعوش خالص. الرقم بقى جاي من
   * الفاتورة كلها زي `qtyTotal` و`itemsTotal`.
   */
  page?: { index: number; total: number; last: boolean; qtyTotal: string; itemsTotal: number; promo: number; /** عدد البنود اللي قبل الورقة دي — ترقيم الصنف بيكمل، ما يبدأش من ١ تاني. */ first?: number },
): string {
  // A customer typed on the invoice has an account too (it starts at zero), so his balance block
  // belongs on the paper exactly like a saved customer's.
  const bal = invoice.party_id || String(invoice.party_name ?? "").trim() ? balIn : undefined;
  // نفس قواعد الشاشة والورقة: كل مبلغ بوحدة، والكمية عدد مش فلوس.
  const cur = currencyOf(settings);
  const narrow = paper === "thermal58";
  // على ٥٨ مم الوحدة في رأس العمود بدل ما تزنق الرقم في خانة ضيقة.
  const cellMoney = (n: number | string | null | undefined) =>
    narrow ? pnum((Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })) : money(n);
  // الوحدة تحت اسم العمود في سطر تاني: ٤٨ مم مش بتاخد «الإجمالي (ج.م)» في خانة واحدة.
  const colUnit = narrow && cur ? `<br><span class="u">${escapeHtml(cur)}</span>` : "";
  // الوحدة أصغر سنة زي باقي البرنامج، عشان «100 ج.م» تدخل خانة السعر في ٢٧٢ بكسل من غير ما تخبط في الكمية.
  // الرقم معزول LTR لوحده، والوحدة برّاه: في سطر عربي الوحدة تيجي على شمال الرقم زي الـA4
  // بالحرف. لو عزلنا الاتنين مع بعض، الوحدة تطلع على يمين الرقم ويتقري «ج.م ٣٠٠».
  const unit = cur ? ` <span class="u">${escapeHtml(cur)}</span>` : "";
  const money = (n: number | string | null | undefined) =>
    `${pnum((Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 }))}${unit}`;
  const qtyText = (n: number | string | null | undefined) => qtyPaper(n);
  // نفس قاعدة الورق: خانة مش موجودة = «—»، مش صفر ومش فاضية.
  const blankCell = (n: number | string | null | undefined) => n === null || n === undefined || n === "";
  const p2 = (n: number) => String(n).padStart(2, "0");
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";

  const logoUrl = logoSrc(settings?.logo_path);
  const logo = logoUrl ? `<img class="logo" src="${escapeHtml(logoUrl)}" alt="" crossorigin="anonymous" />` : "";
  const store = escapeHtml(shopName(settings));
  // One real line each for the address and the phone, so a long name or address wraps by words
  // under the name instead of being squeezed beside the logo one word per line.
  const addressLine = settings?.address ? `<div class="sub">${escapeHtml(settings.address)}</div>` : "";
  const phoneLine = settings?.phone ? `<div class="sub"><span style="direction:ltr;unicode-bidi:isolate">${escapeHtml(settings.phone)}</span></div>` : "";
  const day = new Date(invoice.created_at);
  const isoDate = formatDate(invoice.created_at);
  const partyName = invoice.party_name ? escapeHtml(invoice.party_name) : "—";

  /**
   * ٥٨ مم: سطرين للصنف بدل خمس خانات.
   *
   * الورقة ١٨١px، والخانات الرقمية الثابتة (رقم · كمية · سعر · إجمالي) كانت بتاخد ١٢٧px، فيفضل
   * ٥٤px للاسم = ٤ حروف عربية. «جبنة رومي ١ كجم» كانت بتطلع ٦ سطور في عمود ٥٤px. كل برامج الكاشير
   * على ٥٨ مم بتطبع الصنف على سطر والكمية × السعر = الإجمالي على السطر اللي بعده، ورقم السطر مش
   * محتاجينه (٢٣ ديسمبر ٢٠٢٦). ٨٠ مم زي ما هي — عندها مكان للأعمدة الخمسة.
   */
  const itemRows = items
    .map((it, i) => {
      const name = `${escapeHtml((it.product_name ?? "").trim() || "—")}${Number(it.discount) > 0 ? `<span class="note">خصم ${pctText(it.discount)}%</span>` : ""}${it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : ""}`;
      if (narrow) {
        const q = blankCell(it.qty) ? "—" : pnum(qtyText(it.qty));
        const price = blankCell(it.price) ? "—" : cellMoney(it.price);
        const total = blankCell(it.total) ? "—" : cellMoney(it.total);
        return `<tr class="n"><td class="name" colspan="2">${name}</td></tr><tr class="q"><td class="calc"><span dir="ltr">${q}${it.unit ? ` ${escapeHtml(it.unit)}` : ""} × ${price}</span></td><td class="num money">${total}</td></tr>`;
      }
      return `<tr><td class="ix">${(page?.first ?? 0) + i + 1}</td><td class="name">${name}</td><td class="num">${blankCell(it.qty) ? "—" : pnum(qtyText(it.qty))}${it.unit ? ` <span class="u">${escapeHtml(it.unit)}</span>` : ""}</td><td class="num">${blankCell(it.price) ? "—" : cellMoney(it.price)}</td><td class="num money">${blankCell(it.total) ? "—" : cellMoney(it.total)}</td></tr>`;
    })
    .join("");

  // على ورقة من عدة: المجاميع بتاعة الفاتورة كلها، مش الصفوف اللي على الورقة دي.
  const qtyTotal = page ? page.qtyTotal : totalQtyText(items);
  const itemsTotal = page ? page.itemsTotal : items.reduce((s, it) => s + (Number(it.total) || 0), 0);

  const extras = invoiceExtras(invoice);
  const promo = page ? page.promo : promoSaved(items);
  const previous = bal?.previous ?? 0;
  // نفس دالة الـA4 بالحرف: المرتجع الكاش بيأثر بالباقي الحقيقي مش بإجمالي المرتجع. الحساب المكرر
  // هنا هو اللي كان بيخلي نفس الفاتورة تطبع ١٠٠٠ على A4 و٧٠٠ على الحراري (مراجعة ٤٣).
  const invoiceEffect = isReturn ? returnAccountEffect(invoice) : Number(invoice.total);

  const kv = (label: string, value: string) => `<div class="kv"><div class="k">${label}</div><div class="v">${value}</div></div>`;
  const left = bal ? bal.current : isReturn ? 0 : remainingOf(invoice);
  const linesDiff = Math.round((itemsTotal - (Number(invoice.subtotal) || 0)) * 100) / 100;
  const showLinesDiff = Math.abs(linesDiff) > 0.01;
  const accRows = [
    // «إجمالي البنود» بيتطبع في آخر جدول البنود — كان بيتكرر تحته في kv تاني (١٨ ديسمبر ٢٠٢٦).
    showLinesDiff
      ? kv(
          t("فرق في الفاتورة"),
          `${linesDiff < 0 ? t("البنود أقل من الإجمالي بـ") : t("البنود أكتر من الإجمالي بـ")} ${money(Math.abs(linesDiff))} — ${t("راجعها")}`,
        )
      : "",
    Number(invoice.discount) > 0 ? kv(t("الخصم"), `− ${money(invoice.discount)}`) : "",
    promo > 0 ? kv(t("وفّرت من عروض الكميات"), money(promo)) : "",
    ...extras.map((e) => kv(escapeHtml(e.name), money(e.amount))),
    ...accountLines(invoice, bal, money, paperSide).flatMap((l) => {
      const out = [l.strong ? `<div class="kv rem"><div class="k">${l.label}</div><div class="v">${l.value === t("الرصيد غير متاح") ? l.value : l.value}</div></div>` : kv(l.label, l.value)];
      // سطر «الإجمالي» (السابق + الفاتورة) اتشال: بيطبع نفس رقم «الحساب الحالي» بالحرف تحته.
      return out;
    }),
  ].join("");

  const who = repIdentity(settings);
  const rep = [who.name ? escapeHtml(who.name) : "", who.phone ? `<span style="direction:ltr;unicode-bidi:isolate">${escapeHtml(who.phone)}</span>` : ""].filter(Boolean).join(" ");
  const notes = invoice.notes ? `<div class="notes">${t("ملاحظات:")} ${escapeHtml(invoice.notes)}</div>` : "";

  const ts = textScale();
  const base = Math.round((narrow ? 10 : 12) * ts);
  // Fixed widths in px for the four narrow columns; the item name takes whatever is left and is the
  // only cell allowed to wrap. 58mm prints 48mm, about 181px: 13+28+36+46 leaves 58px for the name. Widths are border-box, padding included.
  const w = narrow ? { ix: 13, qty: 28, price: 38, tot: 48 } : { ix: 18, qty: 52, price: 58, tot: 60 };
  // خانة الفلوس أضيق من الرقم الكبير: «1,234,567.89» بخط ١٤px + الوحدة ≈ ٩٦px في خانة ٦٠px،
  // فالرقم كان بيدخل على العمود اللي جنبه. الخط بينزل درجة لحد ما أطول رقم في الورقة يدخل خانته.
  const amountText = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const longestMoney = Math.max(
    0,
    ...items.flatMap((it) => [amountText(it.total).length, amountText(it.price).length]),
    amountText(itemsTotal).length,
  );
  let moneyPx = base;
  while (moneyPx > 7 && longestMoney * moneyPx * 0.58 > w.price - 4) moneyPx -= 1;
  const css = `<style>
  .rci{font-size:${base}px;line-height:1.3}
  .rci .hdr{text-align:center;padding:0 2px 4px;margin-bottom:4px;border-bottom:1px solid #000}
  .rci .hdr .logo{display:block;margin:0 auto 3px;max-width:100%;max-height:${Math.round(44 * logoScale())}px}
  /* نفس القاعدة على الحراري: اسم الشركة مش أكبر خط في الإيصال. */
  .rci .hdr .store{font-size:${base - 1}px;font-weight:700;line-height:1.25;overflow-wrap:anywhere;word-break:break-word}
  .rci .hdr .sub{font-size:${base - 1}px;margin-top:1px}
  .rci .title{font-size:${base + 2}px;font-weight:800;padding:3px 2px;background:#000;color:#fff}
  .rci .meta{display:grid;grid-template-columns:1fr 1fr;border:1px solid #000;border-top:0}
  .rci .meta .c{padding:2px 4px;min-width:0}
  .rci .meta .c+.c{border-inline-start:1px solid #000}
  .rci .meta .c.full{grid-column:1/-1;border-top:1px solid #000;border-inline-start:0}
  .rci .meta .k{display:block;font-size:${base - 2}px;font-weight:400}
  .rci .meta .v{display:block;font-weight:800;overflow-wrap:anywhere}
  .rci table{table-layout:fixed;width:100%}
  .rci th,.rci td{box-sizing:border-box}
  .rci th,.rci td{padding:3px 2px;font-size:${base}px}
  .rci th{font-size:${base - 2}px;padding-inline:1px;letter-spacing:-0.2px}
  .rci td.num{text-align:right;white-space:nowrap;overflow-wrap:normal;word-break:keep-all;padding-inline:${narrow ? 3 : 2}px;font-size:${moneyPx}px}
  .rci td.ix{white-space:nowrap;overflow-wrap:normal}
  .rci .u{font-size:${narrow ? base - 5 : base - 3}px;font-weight:400;margin-inline-start:1px;white-space:nowrap}
  /* ٥٨ مم: «5 قطعة» في خانة ٢٨px كانت بتطلع فوق عمود السعر ويتقري «5 قطعة38» (٢٣ ديسمبر ٢٠٢٦).
     الرقم في سطر والوحدة تحته في نفس الخانة، ومفيش حاجة بتعدّي على العمود اللي جنبه. */
  .rci td.num.qty{white-space:normal}
  .rci .u.blk{display:block;white-space:nowrap;overflow-wrap:normal;margin-inline-start:0}
  .rci td.name{text-align:start;word-break:normal;overflow-wrap:anywhere}
  /* ٥٨ مم: الصنف سطر كامل بعرض الورقة، وتحته الكمية × السعر = الإجمالي. */
  .rci.n2 td.name{font-weight:700;padding-bottom:1px;border-bottom:0}
  .rci.n2 tr.q td{padding-top:0;border-top:0}
  .rci.n2 td.calc{text-align:start;font-size:${base - 1}px;color:#333;white-space:normal;overflow-wrap:anywhere}
  /* نفس السبب: خانتين في ١٨١px بتقصّ اسم العميل وبتزقّ التاريخ والوقت فوق بعض. على ٥٨ مم كل
     خانة على سطرها بعرض الورقة. */
  .rci.n2 .meta{grid-template-columns:1fr}
  .rci.n2 .meta .c+.c{border-inline-start:0;border-top:1px solid #000}
  /* «إجمالي الخصم» كانت بتتقص «إجمالي الكود» في خانة ضيقة: الكلمة بيلتف بدل ما تتقطع. */
  .rci.n2 .acc .k{white-space:normal}
  .rci .acc .kv{align-items:center}
  .rci .acc .k{flex:1;min-width:0;white-space:normal}
  .rci .acc .v{flex:none;width:auto;min-width:${w.tot}px;text-align:right;white-space:nowrap;overflow-wrap:normal;word-break:keep-all}
  .rci .acc .rem{border-top:2px solid #000;font-size:${base + 1}px}
  .rci .ft{text-align:center}
</style>`;
  const cell = (label: string, value: string, full = false) => `<div class="c${full ? " full" : ""}"><span class="k">${label}</span><span class="v">${value}</span></div>`;

  return `${RECEIPT_TABLE_CSS}${sizeCss()}${css}<div class="doc rc rci${narrow ? " n2" : ""}" dir="${getDir()}" lang="${getLang()}">
    <div class="hdr">${logo}<div class="store">${store}</div>${addressLine}${phoneLine}</div>
    <div class="title">${invoiceTypeLabel(invoice)}</div>
    <div class="meta">
      ${cell(
        t("الرقم"),
        `${invoice.number ? escapeHtml(fullDocNumber(invoice.number)) : ""}${
          qtyTotal && qtyTotal !== "—" ? `<div style="font-weight:700">${t("الأصناف:")} ${escapeHtml(qtyTotal)}</div>` : ""
        }`,
      )}
      ${cell(t("التاريخ"), `<span style="direction:ltr;unicode-bidi:isolate">${formatDateTime(invoice.created_at)}</span>`)}
      ${cell(purchaseSide ? t("المورد") : t("عميل"), partyName, true)}
      ${page ? cell(t("صفحة"), `${pnum(String(page.index))} ${t("من")} ${pnum(String(page.total))}`, true) : ""}
    </div>
    <table>
      <thead>${
        narrow
          ? `<tr><th>${t("الصنف")}</th><th style="width:${w.tot}px">${t("الإجمالي")}${colUnit}</th></tr>`
          : `<tr><th style="width:${w.ix}px">#</th><th>${t("الصنف")}</th><th style="width:${w.qty}px">${t("الكمية")}</th><th style="width:${w.price}px">${t("السعر")}${colUnit}</th><th style="width:${w.tot}px">${t("الإجمالي")}${colUnit}</th></tr>`
      }</thead>
      <tbody>${itemRows || `<tr><td colspan="${narrow ? 2 : 5}">${t("لا توجد بنود")}</td></tr>`}
        ${
          page && !page.last
            ? narrow
              ? `<tr class="tot"><td class="calc">${t("يتبع")}</td><td class="num money">—</td></tr>`
              : `<tr class="tot"><td></td><td class="name">${t("يتبع")}</td><td class="num"></td><td class="num">—</td><td class="num money"></td></tr>`
            : narrow
              ? `<tr class="tot"><td class="calc">${t("الإجمالي")}${qtyTotal && qtyTotal !== "—" ? ` (${pnum(qtyTotal)})` : ""}</td><td class="num money">${cellMoney(itemsTotal)}</td></tr>`
              : `<tr class="tot"><td></td><td class="name">${t("إجمالي البنود")}</td><td class="num">${pnum(qtyTotal)}</td><td class="num"></td><td class="num money">${cellMoney(itemsTotal)}</td></tr>`
        }
      </tbody>
    </table>
    ${page && !page.last ? "" : `<div class="acc">${accRows.replace(/<div class="v">([^<]*)<\/div>/g, (_m, v) => `<div class="v">${pnum(v)}</div>`)}</div>`}
    ${note ? `<div class="ft">${escapeHtml(note)}</div>` : ""}
    ${rep ? `<div class="ft">${rep}</div>` : ""}
    <div class="ft">${escapeHtml(paperFooter(invoice, settings, t("البضاعة المباعة لا تُرد ولا تُستبدل")))}</div>
    ${notes}
  </div>`;
}

/**
 * `note` is a line the paper carries under the seller's details: used when the sheet is a copy of a
 * document that is still on the device (an edit that has not reached the server yet), so the person
 * holding the paper is never told the books already have it.
 */
/**
 * الكمية على الورق بدقتها الحقيقية (١٩ ديسمبر ٢٠٢٦). كانت `maximumFractionDigits: 2`، فوزن ٠٫١٢٥ كجم
 * × ١٠٠ ج بيتطبع «٠٫١٣ كجم» وسطره «١٢٫٥٠ ج» — والعميل يضرب ٠٫١٣ × ١٠٠ = ١٣ ويقول الورقة غلط.
 * الكمية مش فلوس: ما تتقرّبش. المبلغ المخزّن ما بيتغيّرش — ده عرض بس.
 */
function qtyPaper(n: number | string | null | undefined): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return "0";
  // ٦ خانات عشرية بتغطي أي وحدة وزن، و`Number` بيشيل الأصفار الزايدة: ٠٫١٢٥٠٠ ← ٠٫١٢٥.
  return String(Number(v.toFixed(6)));
}

/**
 * مجموع الكميات **بس لو كل البنود بنفس الوحدة**. كرتونة + قطعة + كيس مش رقم، والجمع بينهم كان بيطبع
 * «٧» على فاتورة ٢ كرتونة + ٥ قطع. غير كده «—».
 */
function totalQtyText(items: ReadonlyArray<{ qty?: unknown; unit?: string | null }>): string {
  // الوحدة الفاضية وحدة مستقلة: «٢ كرتونة + ٥ من غير وحدة» مش ٧ كرتونة.
  const units = new Set(items.map((it) => String(it.unit ?? "").trim() || "—"));
  if (units.size > 1) return "—";
  const total = items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  return qtyPaper(total);
}

/**
 * **الرقم على الورق كامل، بالبادئة** (٢٨ ديسمبر ٢٠٢٦، مراجعة البوابة: `invoiceNo()` بتشيل البادئة،
 * ففاتورة `L-CR-16709` وسند `RC-16709` بيطبعوا الاتنين «16709»). العدّاد مشترك بالقصد بين المستندات
 * (قرار ٢٤ ديسمبر)، والبادىء هو اللي بيفرّق بينهم — فطبع الجزء الرقمي وحده هو اللي بيخلي مستندين
 * يبانوا واحد. الورق بيطبع الرقم زي ما هو مخزّن.
 */
function fullDocNumber(number: string | number | null | undefined): string {
  return number === null || number === undefined ? "" : String(number).trim();
}

export function invoiceHtml(invoice: Invoice, items: InvoiceItem[], settings: AppSettings | null, bal?: InvoiceBalance, paper: Paper = getPaper(), note?: string): string {
  if (paper === "a4") return invoiceHtmlA4(invoice, items, settings, bal, note);
  return invoiceHtmlThermal(invoice, items, settings, bal, paper, note);
}

/**
 * Rows per thermal invoice sheet: one sheet still fits one RawBT link.
 *
 * The link carries base64 of the ESC/POS raster, and a 300-line invoice was 1,549,440 characters
 * against a 600,000 cap: the whole canvas was drawn and then thrown away, and on the app's own print
 * path there was no cap at all. A sheet of ~35 rows is about 1,300px, well inside one job.
 */
export const INVOICE_PAGE_ITEMS = 35;

/**
 * The invoice as one thermal sheet per INVOICE_PAGE_ITEMS lines, or a single A4 sheet.
 * The totals and the account block belong to the last sheet, and every sheet says «صفحة N من M».
 */
export function invoicePagesHtml(
  invoice: Invoice,
  items: InvoiceItem[],
  settings: AppSettings | null,
  bal?: InvoiceBalance,
  paper: Paper = getPaper(),
  note?: string,
  perPage: number = INVOICE_PAGE_ITEMS,
): string[] {
  if (paper === "a4") return [invoiceHtml(invoice, items, settings, bal, paper, note)];
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  if (pages === 1) return [invoiceHtml(invoice, items, settings, bal, paper, note)];
  const qtyTotal = totalQtyText(items);
  const itemsTotal = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
  const promoTotal = promoSaved(items);
  const out: string[] = [];
  for (let i = 0; i < pages; i++) {
    const slice = items.slice(i * perPage, (i + 1) * perPage);
    const last = i === pages - 1;
    out.push(
      invoiceHtmlThermal(invoice, slice, settings, bal, paper, note, {
        index: i + 1,
        total: pages,
        last,
        qtyTotal,
        itemsTotal,
        promo: promoTotal,
        /**
         * **ترقيم الصنف بيكمل على الورقة التانية** (٣١ ديسمبر ٢٠٢٦): الورقة كانت بتعيد الترقيم من ١،
         * ففاتورة ٤٠ صنف على ٨٠ مم تطلع ورقتين: الأولى ١–٣٥ والتانية ١–٥ — والعميل يقرا التانية
         * كأنها فاتورة تانية (وفي الداتا ٣ فواتير بـ٤٠ سطر فعلاً).
         */
        first: i * perPage,
      }),
    );
  }
  return out;
}

/**
 * مجموع المدين ومجموع الدائن للحركات اللي على الورقة — جنب الرصيد النهائي.
 *
 * الرصيد لوحده بيقول إحنا فين، مش بيقول دخل وخرج قد إيه. الأرقام دي بتتجمع من نفس الصفوف
 * اللي بتتطبع، فالورق بيجمع على الشاشة بالقرش.
 */
/** هل السطر ده «رصيد سابق» (سطر ترحيل) مش حركة؟ */
function isCarriedRow(r: StatementRow): boolean {
  const label = String(r.label ?? "");
  // «رصيد افتتاحي» كمان: سطر ترحيل مش حركة، وكان بيتجمع في «إجمالي مدين» (١٨ ديسمبر ٢٠٢٦).
  return /رصيد سابق|رصيد مُرحّل|رصيد مرحّل|رصيد افتتاحي/.test(label);
}

function statementTotals(rows: StatementRow[]): { debit: number; credit: number } {
  let debit = 0;
  let credit = 0;
  for (const r of rows) {
    // **«رصيد سابق» ملاحظة مش حركة**: السطر ده بيشيل الرصيد كله في خانة مدين/دائن، فجمعه كان
    // بيضخّم «إجمالي مدين» برصيد الشهور اللي قبله (كشف ديسمبر لعميل عليه ٥٠٠٠ من نوفمبر كان يقول
    // مدين +٥٠٠٠ زيادة).
    if (isCarriedRow(r)) continue;
    debit += Number(r.debit) || 0;
    credit += Number(r.credit) || 0;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { debit: round(debit), credit: round(credit) };
}

/** مجموع صفوف الترحيل (الرصيد الافتتاحي/السابق) — بيتطبع سطر لوحده، مش جوه مدين/دائن. */
export function statementCarriedTotal(rows: StatementRow[]): number {
  let carried = 0;
  for (const r of rows) {
    if (!isCarriedRow(r)) continue;
    carried += (Number(r.debit) || 0) - (Number(r.credit) || 0);
  }
  return Math.round(carried * 100) / 100;
}

/**
 * سطور الإجماليات، بنفس شكل سطر «الرصيد النهائي» — بتطلع على ٥٨ و٨٠مم زي A4.
 *
 * **الرصيد الافتتاحي سطر لوحده** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥١): السطور فوق بتقول «رصيد افتتاحي +٥٠٠»
 * والإجماليات كانت «مدين ٧٠ · دائن ٤٠» — أي حد يجمع العمودين على الورق بيطلع ٣٠ والرصيد تحته ٥٣٠.
 * السطر ده بيخلّي الحساب يقفل: افتتاحي + مدين − دائن = الرصيد.
 */
export function statementTotalsRows(rows: StatementRow[], cur: string): string {
  const { debit, credit } = statementTotals(rows);
  const carried = statementCarriedTotal(rows);
  const carriedRow = carried !== 0 ? kvRow(t("رصيد افتتاحي"), `${pmoney(carried)} ${cur}`) : "";
  return carriedRow + kvRow(t("إجمالي مدين"), `${pmoney(debit)} ${cur}`) + kvRow(t("إجمالي دائن"), `${pmoney(credit)} ${cur}`);
}

/**
 * الحركة في كشف الحساب: **مفيش «−0»** (٢٤ ديسمبر ٢٠٢٦، عيب ٢٥٤). سطر مرتجع ردّ الكاش كان بيطلع
 * «−0 ج.م» والرصيد ما بيتحركش — رقم بإشارة على حاجة مفيش فيها فلوس. الشاشة والورق بياخدوا من هنا.
 */
export function statementMove(debit: number | string | null | undefined, credit: number | string | null | undefined): string {
  const d = Math.abs(Number(debit) || 0) >= 0.005 ? Number(debit) : 0;
  const c = Math.abs(Number(credit) || 0) >= 0.005 ? Number(credit) : 0;
  if (!d && !c) return pmoney(0);
  return d ? `+${pmoney(d)}` : `−${pmoney(c)}`;
}

export function statementHtml(
  title: string,
  partyName: string,
  rows: StatementRow[],
  /**
   * الرصيد النهائي، أو `null` لما السندات مش متقريّة على الجهاز. رقم من غير السندات أسوأ من
   * «غير متاح»: كشف حساب فيه 18,934.76 بدل 1,000.02 هو نفس باج الورق (مني، 14 ديسمبر 2026).
   */
  finalBalance: number | null,
  currency: string,
  sideLabel = "",
  settings?: AppSettings | null,
): string {
  const id = identityOf(settings);
  // **الأصفار ما تتطبعش** (٢٠ ديسمبر ٢٠٢٦): لما البيانات مش على الجهاز، الشاشة بتحمي وتقول
  // «الأرصدة مش متاحة»، والورق كان بيطبع «لا توجد حركات» وإجمالي مدين ٠ وإجمالي دائن ٠ — ورقة
  // بتتسلّم لعميل وتقول إنه ملوش مديونية. الورقة بقت تقول الحقيقة بدل ما تطبع صفر.
  if (rows.length === 0 && finalBalance === null) {
    return docShell(
      `${docHead(id, escapeHtml(title), [[t("الحساب"), escapeHtml(partyName)]])}<p class="note" style="padding:12px 0">${escapeHtml(
        t("الكشف مش متاح على الجهاز — نزّل بيانات الحساب الأول، وبعدها اطبعه"),
      )}</p>${docFoot(id)}`,
    );
  }
  // The same three columns the screen shows: what moved, and where the balance landed after it.
  const cur = escapeHtml(currency);
  const body = docTable(
    [{ label: t("البيان"), kind: "name" }, { label: `${t("الحركة")} (${cur})`, kind: "money", width: colWidth(96, 60) }, { label: `${t("الرصيد")} (${cur})`, kind: "money", width: colWidth(100, 64) }],
    rows.map((r) => [
      `${escapeHtml(r.label)}${r.date ? `<span class="note" style="text-align:right">${pdate(r.date)}</span>` : ""}`,
      r.info ? "" : statementMove(r.debit, r.credit),
      /**
       * **سطر «شيك تحت التحصيل» مالوش رصيد** (٣١ ديسمبر ٢٠٢٦): السطر ده ملاحظة مش حركة، ورصيده
       * مخزّن ٠ عشان ما يتجمعش — والورق كان بيطبع الـ٠ في خانة الرصيد، فالعميل يقرا «رصيد ٠» جنب
       * شيك لسه بيتحصّل. الخانة بتفضل فاضية زي خانة الحركة بالحرف.
       */
      r.info ? "" : pmoney(r.balance),
    ]),
    undefined,
    // **مفيش عامية على ورقة بتطلع للعميل** (قرار مينا، ٢٤ ديسمبر ٢٠٢٦): «مفيش حركات» بقت
    // «لا توجد حركات». نص المستند المطبوع فصحى، والعامية مكانها الشاشة.
    t("لا توجد حركات"),
  );
  const total = kvRow(
    t("الرصيد الحالي"),
    finalBalance === null ? escapeHtml(t("الرصيد غير متاح")) : `${pmoney(finalBalance)} ${cur}${sideLabel ? ` ${escapeHtml(sideLabel)}` : ""}`,
  );
  return docShell(`${docHead(id, escapeHtml(title), [[t("الحساب"), escapeHtml(partyName)]])}${body}${statementTotalsRows(rows, cur)}${total}${docFoot(id)}`);
}

/** Statement rows per printed sheet: a row is two lines (label and date), so fewer than the stock report. */
const STATEMENT_PAGE_ROWS = 28;

/**
 * The statement as one sheet per STATEMENT_PAGE_ROWS rows. A customer with hundreds of movements
 * used to become one canvas thousands of pixels tall: drawing it and turning it into printer bytes
 * froze the phone. Each sheet is small; the balance line sits on the last one. A short statement is
 * one sheet, exactly as before.
 */
export function statementPagesHtml(
  title: string,
  partyName: string,
  rows: StatementRow[],
  finalBalance: number | null,
  currency: string,
  sideLabel = "",
  settings?: AppSettings | null,
  perPage: number = STATEMENT_PAGE_ROWS,
): string[] {
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  if (pages === 1) return [statementHtml(title, partyName, rows, finalBalance, currency, sideLabel, settings)];
  const id = identityOf(settings);
  const cur = escapeHtml(currency);
  const num = (n: number) => (getLang() === "ar" ? n.toLocaleString("ar-EG-u-nu-latn") : String(n));
  const cols: DocCol[] = [{ label: t("البيان"), kind: "name" }, { label: `${t("الحركة")} (${cur})`, kind: "money", width: colWidth(96, 60) }, { label: `${t("الرصيد")} (${cur})`, kind: "money", width: colWidth(100, 64) }];
  const out: string[] = [];
  for (let i = 0; i < pages; i++) {
    const slice = rows.slice(i * perPage, (i + 1) * perPage);
    const body = docTable(
      cols,
      slice.map((r) => [
        `${escapeHtml(r.label)}${r.date ? `<span class="note" style="text-align:right">${pdate(r.date)}</span>` : ""}`,
        r.info ? "" : statementMove(r.debit, r.credit),
        // سطر «شيك تحت التحصيل» ملاحظة مش حركة: خانة الرصيد فاضية، مش ٠ (٣١ ديسمبر ٢٠٢٦).
        r.info ? "" : pmoney(r.balance),
      ]),
    );
    const last = i === pages - 1;
    const total = last
      ? statementTotalsRows(rows, cur) + kvRow(
          t("الرصيد الحالي"),
          finalBalance === null ? escapeHtml(t("الرصيد غير متاح")) : `${pmoney(finalBalance)} ${cur}${sideLabel ? ` ${escapeHtml(sideLabel)}` : ""}`,
        )
      : "";
    const pageLine = kvRow(t("صفحة"), `${num(i + 1)} ${t("من")} ${num(pages)}`);
    out.push(docShell(`${docHead(id, escapeHtml(title), [[t("الحساب"), escapeHtml(partyName)]])}${pageLine}${body}${total}${docFoot(id)}`));
  }
  return out;
}

export function inventoryHtml(
  storeName: string,
  rows: Array<{ name: string; unit: string; qty: number; cost: number }>,
  currency: string,
  settings?: AppSettings | null,
  /** تحذيرات الشاشة: صنف بكمية من غير سعر شراء قيمته مش صفر، هي مش معروفة. */
  notes?: string[] | undefined,
): string {
  const id = identityOf(settings, storeName);
  const total = rows.reduce((s, r) => s + Math.round(r.qty * r.cost * 100) / 100, 0);
  // صف بلا سعر شراء قيمته **مش معروفة**، مش صفر: «0.00» في عمود القيمة بيتقري كإن الصنف ما لهوش قيمة.
  const valueOf = (r: { qty: number; cost: number }) => (Number(r.cost) > 0 ? pmoney(r.qty * r.cost) : "—");
  const body = docTable(
    [{ label: t("الصنف"), kind: "name" }, { label: t("الكمية"), width: colWidth(58, 32) }, { label: t("التكلفة"), kind: "money", width: colWidth(56, 38) }, { label: currency ? `${t("القيمة")} (${escapeHtml(currency)})` : t("القيمة"), kind: "money", width: colWidth(62, 42) }],
    rows.map((r) => [escapeHtml(r.name), `${pmoney(r.qty)} ${escapeHtml(r.unit)}`, Number(r.cost) > 0 ? pmoney(r.cost) : "—", valueOf(r)]),
    [t("الإجمالي"), "", "", pmoney(total)],
  );
  return docShell(`${docHead(id, t("تقرير المخزون"), [[t("التاريخ"), pstamp()]])}${docNotes(notes)}${body}${docFoot(id)}`);
}

/** Rows per thermal page: about what one RawBT job carries as a 576-dot raster. */
export const INVENTORY_PAGE_ROWS = 55;

/**
 * The inventory report cut into pages for a thermal printer. Every page is a whole boxed sheet of
 * its own (store, title, «صفحة ١ من ٧», its rows); the grand total sits on the last page only.
 * A short report is one page and carries no page line, exactly as before.
 */
export function inventoryPagesHtml(
  storeName: string,
  rows: Array<{ name: string; unit: string; qty: number; cost: number }>,
  currency: string,
  settings?: AppSettings | null,
  perPage: number = INVENTORY_PAGE_ROWS,
  /** نفس تحذيرات الشاشة، على كل ورقة: الورقة اللي فيها الإجمالي هي اللي بتتقري لوحدها. */
  notes?: string[] | undefined,
): string[] {
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  if (pages === 1) return [inventoryHtml(storeName, rows, currency, settings, notes)];
  const id = identityOf(settings, storeName);
  const total = rows.reduce((s, r) => s + Math.round(r.qty * r.cost * 100) / 100, 0);
  const num = (n: number) => (getLang() === "ar" ? n.toLocaleString("ar-EG-u-nu-latn") : String(n));
  const cols: DocCol[] = [{ label: t("الصنف"), kind: "name" }, { label: t("الكمية"), width: colWidth(58, 32) }, { label: t("التكلفة"), kind: "money", width: colWidth(56, 38) }, { label: currency ? `${t("القيمة")} (${escapeHtml(currency)})` : t("القيمة"), kind: "money", width: colWidth(62, 42) }];
  const out: string[] = [];
  for (let i = 0; i < pages; i++) {
    const slice = rows.slice(i * perPage, (i + 1) * perPage);
    const last = i === pages - 1;
    const body = docTable(
      cols,
      slice.map((r) => [escapeHtml(r.name), `${pmoney(r.qty)} ${escapeHtml(r.unit)}`, Number(r.cost) > 0 ? pmoney(r.cost) : "—", Number(r.cost) > 0 ? pmoney(r.qty * r.cost) : "—"]),
      last ? [t("الإجمالي"), "", "", pmoney(total)] : undefined,
    );
    const pageLine = kvRow(t("صفحة"), `${num(i + 1)} ${t("من")} ${num(pages)}`);
    out.push(docShell(`${docHead(id, t("تقرير المخزون"), [[t("التاريخ"), pstamp()]])}${pageLine}${docNotes(notes)}${body}${docFoot(id)}`));
  }
  return out;
}

/** A receipt/payment voucher (سند قبض / سند صرف): the same sheet, filled with one payment. */
export function voucherHtml(
  settings: AppSettings | null,
  payment: Payment,
  partyName: string,
  balanceAfter: number | null,
  /** A split voucher's parts. One voucher, one piece of paper, and the total is the sum of its own parts. */
  parts?: Array<{ method: string | null; amount: number; reference: string | null }> | undefined,
): string {
  const id = identityOf(settings);
  const cur = escapeHtml(currencyOf(settings));
  // الورق بيتكلم عن اتجاه الفلوس: «استلمنا من» للسند القبض، «دفعنا إلى» للسند الصرف — بغض النظر
  // عن نوع الطرف. سند صرف لعميل (مرتجع كاش) كان بيتطبع «سند قبض / استلمنا من» وهو فلوس خارجة.
  // **اتجاه الفلوس**: الاتجاه المخزّن، ومعه إشارة المبلغ. سند مرتجع كاش (مبلغ سالب) كان بيتطبع
  // «سند قبض / استلمنا من» بمبلغ سالب، لأن الاتجاه بيتحدد من نوع الطرف لما العمود فاضي.
  const split = parts && parts.length > 1 ? parts : null;
  // **السند المقسم أثر واحد بمجموع أجزائه** (٣٠ ديسمبر ٢٠٢٦): الأثر كان بيتحسب من `payment.amount`
  // وهو الجزء الأول بس، و«المبلغ المحصّل» من مجموع الأجزاء — فسند ٥٠٠ + ٣٠٠ كان بيطلع
  // «قبل ١٬٧٠٠ · حصّل ٨٠٠ · بعد ١٬٢٠٠»، والسطور ما تقفلش. الكشف بيعرض السند صف واحد برصيد ما بعد
  // كل أجزائه، فالورق لازم يقرا نفس الرقم.
  const signed = split ? split.reduce((sum, part) => sum + (Number(part.amount) || 0), 0) : Number(payment.amount) || 0;
  const effect = voucherEffect(payment.party_type, directionOf(payment), signed);
  const isReceipt = directionOf(payment) === "in" && signed >= 0;
  // The paper has to answer the question by itself: what the account stood at, what this payment
  // did, and where it left the account. A payment always moves the balance down by its own amount,
  // for a customer and for a supplier alike, so the opening figure is the closing one plus it.
  // مفيش سالب على ورق حد: المبلغ بيتطبع بقيمته المطلقة، والاتجاه هو اللي بيقول داخل ولا خارج.
  const amount = Math.abs(signed);
  const after = balanceAfter === null ? null : Number(balanceAfter) || 0;
  // الحساب قبل = بعد **ناقص الأثر**. المعادلة القديمة (`after + amount`) كانت صح للسند القبض بس،
  // وسند الصرف كان بيطلع «قبل» أعلى من الحقيقي بضعف المبلغ.
  const before = after === null ? null : after - effect;
  const moneyRow = (label: string, value: number) => `<div class="kv"><div class="k">${label}</div><div class="v money">${pnum(`${pmoney(value)} ${cur}`)}</div></div>`;
  const meta: Array<[string, string]> = [
    // **رقم السند على الورق** (عيب ٣٣٥): الورق كان بيطلع من غير رقم، فما ينفعش يتقال عليه حاجة.
    // الرقم بييجي مع السند من `voucher-numbers.ts`؛ سند لسه مالوش رقم بيتطبع من غير السطر ده.
    ...(payment.voucher_no ? ([[t("رقم السند"), escapeHtml(String(payment.voucher_no))]] as Array<[string, string]>) : []),
    [t("التاريخ"), pstamp(payment.created_at)],
    [isReceipt ? t("استلمنا من") : t("دفعنا إلى"), escapeHtml(partyName)],
  ];
  // With no invoice list on the device the account figures are unknown, and a paper that prints
  // zeros for them is worse than one that leaves them out.
  const account =
    after === null || before === null
      ? moneyRow(isReceipt ? t("المبلغ المحصّل") : t("المبلغ المصروف"), amount)
      : moneyRow(isReceipt ? t("الحساب قبل التحصيل") : t("الحساب قبل الصرف"), before) +
        moneyRow(isReceipt ? t("المبلغ المحصّل") : t("المبلغ المصروف"), amount) +
        moneyRow(isReceipt ? t("الحساب بعد التحصيل") : t("الحساب بعد الصرف"), after);
  // How the money arrived, when the record knows: a cheque or a transfer also carries its number.
  // A split voucher prints each part on its own line, so the parts on the paper add up to the total
  // printed above them and the paper can be checked against what actually came in.
  const method = split
    ? kvRow(t("طريقة التحصيل"), escapeHtml(t("مقسم على {n} طرق", { n: split.length }))) +
      split
        .map((part) =>
          kvRow(
            escapeHtml([part.method ? t(part.method) : t("بدون طريقة"), part.reference ?? ""].filter(Boolean).join(" • ")),
            // **الجزء بيتطبع بقيمته المطلقة زي الإجمالي فوقه** (٣٠ ديسمبر ٢٠٢٦): سند صرف مقسم كان
            // بيطلع «المبلغ المصروف ٥٠٠» وتحته «−٣٠٠ · −٢٠٠» — سالب على ورق حد، والإجمالي موجب.
            `<span class="money">${pnum(`${pmoney(Math.abs(Number(part.amount) || 0))} ${cur}`)}</span>`,
          ),
        )
        .join("")
    : payment.method
      ? kvRow(t("طريقة الدفع"), escapeHtml(t(payment.method)))
      : "";
  const reference = !split && payment.method && payment.reference ? kvRow(t("المرجع"), escapeHtml(payment.reference)) : "";
  const notes = payment.notes ? kvRow(t("ملاحظات"), escapeHtml(payment.notes)) : "";
  /**
   * **تذييل السند هو تذييل الشركة المحفوظ** (٢٤ ديسمبر ٢٠٢٦): السند كان بيطبع اسم/رقم «أول فتح»
   * («محل النور 01000000000») بينما الفاتورة بتطبع التذييل اللي في الإعدادات. تذييل واحد لكل الورق،
   * والهوية بتفضل بديل لما مفيش تذييل مكتوب.
   */
  const voucherFoot = settings?.invoice_footer ? { ...id, footer: settings.invoice_footer } : id;
  return docShell(`${docHead(id, isReceipt ? t("سند قبض") : t("سند صرف"), meta)}${account}${method}${reference}${notes}${docFoot(voucherFoot)}`);
}

export interface AccountsSection {
  title: string;
  /** Label of the balance column, e.g. "المستحق على العميل". */
  balanceLabel: string;
  rows: Array<{ name: string; phone?: string | null; balance: number }>;
  /**
   * The same figure over everyone, before the search or «أصحاب الأرصدة فقط» narrowed the rows.
   * When it differs from the rows handed in, the paper prints both, so a filtered total can never
   * be read as the whole book.
   */
  allTotal?: number | undefined;
}

/** Names and balances of customers and/or suppliers, with a total per section (A4 or thermal). */
export function accountsSummaryHtml(storeName: string, sections: AccountsSection[], currency: string, settings?: AppSettings | null, notes?: string[] | undefined): string {
  const id = identityOf(settings, storeName);
  const cur = escapeHtml(currency);
  const table = `<table><thead><tr><th>${t("الاسم")}</th><th style="width:${colWidth(112, 64)}px">${t("الرصيد")} (${cur})</th></tr></thead><tbody>${sections
    .map((section) => {
      const total = section.rows.reduce((sum, r) => sum + r.balance, 0);
      const narrowed = section.allTotal !== undefined && Math.abs(section.allTotal - total) > 0.004;
      const rows = section.rows
        .map((r) => `<tr><td class="name">${escapeHtml(r.name)}${r.phone ? `<span class="note">${escapeHtml(r.phone)}</span>` : ""}</td><td class="money">${pnum(pmoney(r.balance))}</td></tr>`)
        .join("");
      return (
        `<tr class="grp"><td colspan="2">${escapeHtml(section.title)}<span class="note">${escapeHtml(section.balanceLabel)}</span></td></tr>` +
        (rows || `<tr><td colspan="2">${t("لا توجد بيانات")}</td></tr>`) +
        `<tr class="tot"><td class="name">${narrowed ? t("إجمالي المعروض") : t("الإجمالي")}</td><td class="money">${pnum(pmoney(total))}</td></tr>` +
        (narrowed ? `<tr class="tot"><td class="name">${t("إجمالي الكل قبل الفلتر")}</td><td class="money">${pnum(pmoney(section.allTotal ?? 0))}</td></tr>` : "")
      );
    })
    .join("")}</tbody></table>`;
  return docShell(`${docHead(id, t("كشف الحسابات"), [[t("التاريخ"), pstamp()]])}${docNotes(notes)}${table}${docFoot(id)}`);
}

/**
 * صفوف الورقة الواحدة في كشف الحسابات الحراري.
 *
 * الكشف كان بيتطبع كصورة واحدة مهما طال: ٢٠٤ عميل + ١٠ موردين = صورة طولها أمتار، والطابعة
 * بترفضها («الإيصال طويل زيادة على الطابعة») أو بتقطع في نص سطر. نفس اللي اتعمل في تقرير المخزون:
 * الورقة بتتقسم على صفوف، وكل ورقة بتطلع لوحدها بعنوانها ورقم صفحتها.
 */
export const ACCOUNTS_PAGE_ROWS = 50;

/**
 * كشف الحسابات مقسوم على ورقات للطابعة الحرارية: كل ورقة ورقة كاملة (المتجر، العنوان،
 * «صفحة ١ من ٥»، صفوفها)، والعنوان بيتكرر أول ورقة من كل قسم. الإجمالي بيقف على آخر ورقة
 * من القسم بس، ومعه «إجمالي الكل قبل الفلتر» لو الشاشة مفلترة — نفس قاعدة الورقة الواحدة.
 * الكشف القصير ورقة واحدة زي ما هو، من غير رقم صفحة.
 */
export function accountsSummaryPagesHtml(
  storeName: string,
  sections: AccountsSection[],
  currency: string,
  settings?: AppSettings | null,
  notes?: string[] | undefined,
  perPage: number = ACCOUNTS_PAGE_ROWS,
): string[] {
  const totalRows = sections.reduce((n, s) => n + s.rows.length, 0);
  const sheetCount = Math.max(1, Math.ceil(totalRows / Math.max(1, perPage)));
  if (sheetCount === 1) return [accountsSummaryHtml(storeName, sections, currency, settings, notes)];
  const id = identityOf(settings, storeName);
  const cur = escapeHtml(currency);
  const num = (n: number) => (getLang() === "ar" ? n.toLocaleString("ar-EG-u-nu-latn") : String(n));
  const width = colWidth(112, 64);
  type Piece = { section: AccountsSection; rows: AccountsSection["rows"]; continued: boolean; last: boolean };
  const pieces: Piece[] = [];
  for (const section of sections) {
    if (section.rows.length === 0) {
      pieces.push({ section, rows: [], continued: false, last: true });
      continue;
    }
    for (let i = 0; i < section.rows.length; i += perPage) {
      pieces.push({ section, rows: section.rows.slice(i, i + perPage), continued: i > 0, last: i + perPage >= section.rows.length });
    }
  }
  return pieces.map((piece, index) => {
    const sectionTotal = piece.section.rows.reduce((sum, r) => sum + r.balance, 0);
    const narrowed = piece.section.allTotal !== undefined && Math.abs(piece.section.allTotal - sectionTotal) > 0.004;
    const rows = piece.rows
      .map((r) => `<tr><td class="name">${escapeHtml(r.name)}${r.phone ? `<span class="note">${escapeHtml(r.phone)}</span>` : ""}</td><td class="money">${pnum(pmoney(r.balance))}</td></tr>`)
      .join("");
    const head =
      `<tr class="grp"><td colspan="2">${escapeHtml(piece.section.title)}${piece.continued ? ` — ${t("تابع")}` : ""}` +
      `<span class="note">${escapeHtml(piece.section.balanceLabel)}</span></td></tr>`;
    const totals = piece.last
      ? `<tr class="tot"><td class="name">${narrowed ? t("إجمالي المعروض") : t("الإجمالي")}</td><td class="money">${pnum(pmoney(sectionTotal))}</td></tr>` +
        (narrowed ? `<tr class="tot"><td class="name">${t("إجمالي الكل قبل الفلتر")}</td><td class="money">${pnum(pmoney(piece.section.allTotal ?? 0))}</td></tr>` : "")
      : "";
    const body = rows || (piece.last ? `<tr><td colspan="2">${t("لا توجد بيانات")}</td></tr>` : "");
    const table = `<table><thead><tr><th>${t("الاسم")}</th><th style="width:${width}px">${t("الرصيد")} (${cur})</th></tr></thead><tbody>${head}${body}${totals}</tbody></table>`;
    const pageLine = kvRow(t("صفحة"), `${num(index + 1)} ${t("من")} ${num(pieces.length)}`);
    return docShell(`${docHead(id, t("كشف الحسابات"), [[t("التاريخ"), pstamp()]])}${pageLine}${docNotes(notes)}${table}${docFoot(id)}`);
  });
}

export function accountsSummaryText(storeName: string, sections: AccountsSection[], currency: string, notes?: string[] | undefined): string {
  return (
    `${storeName}\n${t("كشف الحسابات")}${notesText(notes)}\n` +
    sections
      .map((s) => {
        const total = s.rows.reduce((sum, r) => sum + r.balance, 0);
        const narrowed = s.allTotal !== undefined && Math.abs(s.allTotal - total) > 0.004;
        return (
          `------------------------\n${s.title}\n` +
          s.rows.map((r, i) => `${i + 1}. ${r.name}: ${formatMoney(r.balance)}`).join("\n") +
          `\n${narrowed ? t("إجمالي المعروض:") : t("الإجمالي:")} ${formatMoney(total)} ${currency}` +
          (narrowed ? `\n${t("إجمالي الكل قبل الفلتر:")} ${formatMoney(s.allTotal ?? 0)} ${currency}` : "")
        );
      })
      .join("\n")
  );
}

/**
 * Collections / debt aging printout (التحصيل): who owes, how much, and since when.
 *
 * Seven columns do not fit 72mm of paper, so each customer is two bordered rows: the name and what
 * they owe, then their four age buckets side by side under it. Every field survives, and the money
 * still lines up in one column.
 */
export function collectionsHtml(
  storeName: string,
  title: string,
  rows: Array<{ name: string; owed: number; /** عمر أقدم مستحق، أو null لما يبقى رصيد افتتاحي (مالوش تاريخ) */ oldestDays: number | null; d0_30: number; d31_60: number; d61_90: number; over90: number }>,
  currency: string,
  settings?: AppSettings | null,
  /** What everyone owes, before the bucket or the search narrowed the rows: printed beside the shown total. */
  allTotal?: number | undefined,
  /** تحذيرات الشاشة: «أرقام من نسخة محفوظة — التاريخ». ورقة بتروح للعميل كأنها أرقام النهاردة. */
  notes?: string[] | undefined,
): string {
  const id = identityOf(settings, storeName);
  const cur = escapeHtml(currency);
  const total = rows.reduce((s, r) => s + r.owed, 0);
  const narrowed = allTotal !== undefined && Math.abs(allTotal - total) > 0.004;
  const bucket = (label: string, value: number) => `<td><span class="note">${label}</span>${pnum(pmoney(value))}</td>`;
  const body = rows
    .map(
      (r) =>
        `<tr><td class="name">${escapeHtml(r.name)}<span class="note">${r.oldestDays === null ? t("أقدم مستحق: رصيد افتتاحي") : t("أقدم مستحق منذ {n} يوم", { n: r.oldestDays })}</span></td><td class="money">${pnum(pmoney(r.owed))}</td></tr>` +
        `<tr class="bk"><td colspan="2" style="padding:0"><table class="bkt"><tbody><tr>${bucket(t("حتى 30"), r.d0_30)}${bucket("31–60", r.d31_60)}${bucket("61–90", r.d61_90)}${bucket("+90", r.over90)}</tr></tbody></table></td></tr>`,
    )
    .join("");
  const table = `<table><thead><tr><th>${t("الاسم")}</th><th style="width:${colWidth(96, 58)}px">${t("المستحق")} (${cur})</th></tr></thead><tbody>${
    body || `<tr><td colspan="2">${t("لا توجد بيانات")}</td></tr>`
  }${rows.length ? `<tr class="tot"><td class="name">${narrowed ? t("إجمالي المعروض") : t("الإجمالي")}</td><td class="money">${pnum(pmoney(total))}</td></tr>` : ""}${
    narrowed ? `<tr class="tot"><td class="name">${t("إجمالي الكل قبل الفلتر")}</td><td class="money">${pnum(pmoney(allTotal ?? 0))}</td></tr>` : ""
  }</tbody></table>`;
  return docShell(`${docHead(id, escapeHtml(title), [[t("التاريخ"), pstamp()]])}${docNotes(notes)}${table}${docFoot(id)}`);
}

export function quotationHtml(q: Quotation, settings: AppSettings | null, paper: Paper = getPaper()): string {
  // Latin digits on the printed quotation, like the invoice.
  // عملة الورقة: عرض السعر كان بيطلع أرقام بلا وحدة خالص (١٨ ديسمبر ٢٠٢٦).
  const cur = currencyOf(settings);
  const money = (n: number | string | null | undefined) =>
    `${pnum((Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 }))}${cur ? ` ${escapeHtml(cur)}` : ""}`;
  const p2 = (n: number) => String(n).padStart(2, "0");
  const stamp = (d: Date) => cairoStamp(d);
  const day = new Date(q.created_at);
  // الورق بتاريخ زي الشاشة (18/12/2026)، مش ISO: الرقم اللي على الورق لازم يتقري زي اللي في البرنامج.
  const iso = formatDate(q.created_at);
  const rows = (q.items ?? [])
    .map(
      (it, i) =>
        `<tr><td>${i + 1}</td><td class="name">${escapeHtml(it.product_name)}${Number(it.discount) > 0 ? ` <span class="note">(−${pctText(it.discount)}%)</span>` : ""}${it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : ""}</td><td>${money(it.qty)}${it.unit ? ` ${escapeHtml(it.unit)}` : ""}</td><td>${money(it.price)}</td><td>${money(it.total)}</td></tr>`,
    )
    .join("");
  const qtyTotal = totalQtyText(q.items ?? []);
  const subtotal = (q.items ?? []).reduce((s, it) => s + Number(it.total), 0);
  const extras = q.extra_charges ?? [];
  const row = (k: string, v: string, hl = false) => `<tr${hl ? ' class="hl"' : ""}><td class="k">${k}</td><td class="v">${v}</td><td class="f"></td></tr>`;
  const accRows = [
    Number(q.discount) > 0 || extras.length > 0 ? [t("إجمالي البنود"), money(subtotal), false] as const : null,
    Number(q.discount) > 0 ? [t("الخصم"), money(q.discount), false] as const : null,
    ...extras.map((e) => [escapeHtml(e.name), money(e.amount), false] as const),
    [t("إجمالي العرض"), money(q.total), true] as const,
  ].filter((r): r is readonly [string, string, boolean] => r !== null);
  const foot = `${q.notes ? `<div>${t("ملاحظات:")} ${escapeHtml(q.notes)}</div>` : ""}<div>${escapeHtml(settings?.invoice_footer || t("هذا العرض ساري لمدة 7 أيام من تاريخه"))}</div><div><span style="direction:ltr;unicode-bidi:isolate">${stamp(day)}</span></div>`;
  if (paper === "a4") {
    return `${A4_INVOICE_CSS}<div class="doc inv2" dir="${getDir()}" lang="${getLang()}">
    <div class="hd">
      <div>${t("العميل")}: ${escapeHtml(q.party_name || t("نقدي"))}</div>
      <div class="c">${t("عرض سعر")}</div>
      <div class="l">${logoImg(settings) ? `<img src="${escapeHtml(logoSrc(settings?.logo_path) ?? "")}" alt="" crossorigin="anonymous" /> ` : ""}${escapeHtml(shopName(settings))}</div>
      <div>${t("الرقم:")} ${escapeHtml(q.number || "")}</div>
      <div class="c"><span style="direction:ltr;unicode-bidi:isolate">${iso}</span></div>
      <div class="l">${escapeHtml(settings?.phone || "")}</div>
    </div>
    <table class="items"><thead><tr><th style="width:36px">${t("م")}</th><th>${t("الصنف")}</th><th style="width:90px">${t("الكمية")}</th><th style="width:90px">${t("السعر")}</th><th style="width:100px">${t("الإجمالي")}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${t("لا توجد بنود")}</td></tr>`}
    <tr class="tot"><td></td><td class="name">${t("إجمالي البنود")}</td><td>${qtyTotal}</td><td></td><td>${money(subtotal)}</td></tr></tbody></table>
    <table class="acc"><tbody>${accRows.map((r) => row(r[0], r[1], r[2])).join("")}</tbody></table>
    <div class="ft">${foot}</div>
  </div>`;
  }
  const id = identityOf(settings);
  const meta: Array<[string, string]> = [
    ...(q.number ? [[t("الرقم"), escapeHtml(q.number)] as [string, string]] : []),
    [t("التاريخ"), `<span style="direction:ltr;unicode-bidi:isolate">${iso}</span>`],
    [t("العميل"), `${escapeHtml(q.party_name || t("نقدي"))}${q.party_phone ? `<span class="note">${escapeHtml(q.party_phone)}</span>` : ""}`],
  ];
  const table = docTable(
    [{ label: "#", width: 22 }, { label: t("الصنف"), kind: "name" }, { label: t("الكمية"), width: 38 }, { label: t("السعر"), width: 40 }, { label: t("الإجمالي"), kind: "money", width: 48 }],
    (q.items ?? []).map((it, i) => [
      String(i + 1),
      `${escapeHtml(it.product_name)}${Number(it.discount) > 0 ? `<span class="note">خصم ${pctText(it.discount)}%</span>` : ""}${it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : ""}`,
      money(it.qty),
      money(it.price),
      money(it.total),
    ]),
    ["", t("الإجمالي"), qtyTotal, "", money(subtotal)],
    t("لا توجد بنود"),
  );
  const account = accRows.map(([k, v, hl]) => kvRow(k, hl ? `<b>${v}</b>` : v)).join("");
  const notes = q.notes ? kvRow(t("ملاحظات"), escapeHtml(q.notes)) : "";
  return docShell(`${docHead(id, t("عرض سعر"), meta)}${table}${account}${notes}${docFoot(id, settings?.invoice_footer || t("هذا العرض ساري لمدة 7 أيام من تاريخه"))}`);
}

export function quotationText(q: Quotation, settings: AppSettings | null): string {
  const lines = (q.items ?? []).map((it, i) => `${i + 1}. ${it.product_name} × ${formatQty(it.qty)} = ${formatMoney(it.total)}`);
  const subtotal = (q.items ?? []).reduce((s, it) => s + Number(it.total), 0);
  const extras = q.extra_charges ?? [];
  // The paper shows the lines, the extras and then the net; the text said only «الخصم» and «الصافي»,
  // so a quotation with delivery or loading read as if the net came from the lines alone.
  const money: string[] = [];
  if (Number(q.discount) > 0 || extras.length > 0) money.push(`${t("إجمالي البنود:")} ${formatMoney(subtotal)}`);
  if (Number(q.discount) > 0) money.push(`${t("الخصم:")} ${formatMoney(q.discount)}`);
  for (const e of extras) money.push(`${e.name}: ${formatMoney(e.amount)}`);
  money.push(`${t("الصافي:")} ${formatMoney(q.total)} ${currencyOf(settings)}`);
  return (
    `${shopName(settings)}\n${t("عرض سعر")} ${q.number || ""}\n${t("العميل")}: ${q.party_name || ""}\n${formatDateTime(q.created_at)}\n------------------------\n` +
    lines.join("\n") +
    `\n------------------------\n${money.join("\n")}` +
    (q.notes ? `\n${t("ملاحظات:")} ${q.notes}` : "")
  );
}

/** A printable version of the reports page. */
/**
 * Report printout: the same boxed table as the receipt, so a shop that prints both sees one program.
 * Header line with the logo, a title box, then the rows as bordered label/value cells with the money
 * column right-aligned in its cell.
 */
/**
 * The period report, on the same boxed sheet as the invoice it belongs to: identity line, a bordered
 * title, bordered label/value boxes, then the numbers as bordered rows with the money right-aligned
 * in its own cell. Same markup and type scale as the receipt, so the two printouts read as one set.
 */
export function reportHtml(
  storeName: string,
  period: string,
  rows: Array<[string, string]>,
  currency: string,
  logoUrl?: string | null,
  contact?: string | null,
  footer?: string | null,
): string {
  const logo = logoUrl ? `<img class="logo" src="${escapeHtml(logoUrl)}" alt="" crossorigin="anonymous" />` : "";
  const day = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  /**
   * ٥٨ مم: مفيش عمودين. البيان سطر بعرض الورقة، والقيمة على السطر اللي بعده.
   *
   * التقرير على ٤٨ مم كان بيطبع عمودين ثابتين: البيان بيتقطع من الشمال («بيع» / «سعار الأصناف)»)،
   * والأرقام تطبع فوق الأسماء («506» فوق «بيع»)، والهيدر نصه برة الورقة، والسطر اللي قيمته صفر
   * يطلع «ج.م» لوحدها بعد ما الرقم يتقطع (٢٣ ديسمبر ٢٠٢٦). نفس حل الفاتورة.
   */
  const narrow = narrowPaper();
  const body = narrow
    ? rows
        .map(
          ([k, v]) =>
            `<tr class="n"><td class="name" colspan="2">${escapeHtml(k)}</td></tr><tr class="q"><td class="calc" colspan="2">${escapeHtml(v)}</td></tr>`,
        )
        .join("")
    : rows.map(([k, v]) => `<tr><td class="name">${escapeHtml(k)}</td><td class="money">${escapeHtml(v)}</td></tr>`).join("");
  // **سطر تحت اسم المتجر لازم يقول حاجة**: لما مفيش تليفون ولا عنوان كان بيفضل «ج.م» لوحدها
  // تحت الاسم — رقم من غير رقم (٢٣ ديسمبر ٢٠٢٦).
  const sub = contact ? escapeHtml(contact) : "";
  return `${RECEIPT_TABLE_CSS}<div class="doc rc${narrow ? " narrow" : ""}" dir="${getDir()}" lang="${getLang()}">
    <div class="id"><div class="who"><div class="store">${escapeHtml(storeName)}</div><div class="sub">${sub}</div></div>${logo}</div>
    <div class="title">${t("تقرير")} — ${escapeHtml(period)}</div>
    <div class="kv"><div class="k">${t("التاريخ")}</div><div class="v">${pstamp(day)}</div></div>
    <table class="report"><thead>${
      narrow
        ? `<tr><th colspan="2">${t("البيان")}</th></tr>`
        : `<tr><th>${t("البيان")}</th><th style="width:120px">${t("القيمة")}</th></tr>`
    }</thead><tbody>${body}</tbody></table>
    ${footer ? `<div class="ft">${escapeHtml(footer)}</div>` : ""}
  </div>`;
}

function fullDoc(inner: string, paper: Paper = getPaper()): string {
  // No @page here: the page size needs the height of the receipt, which is only known once it is laid out.
  const width = printableWidthMm(paper);
  return `<!doctype html><html lang="${getLang()}" dir="${getDir()}"><head><meta charset="utf-8"><title>${t("طباعة")}</title>
  <!-- الخطوط من البيلد مش من الشبكة: الورق بيتطبع من نفس البرنامج، وطلب Google Fonts وقت الطباعة
       كان بيبطّأ الفتح على نت ضعيف. لو المستند اتفتح بره البرنامج، الخط بيرجع للخط الافتراضي. -->
  <style>@import url('/fonts.css');</style>
  <style>${PRINT_CSS}${
    paper === "a4"
      ? // The boxed sheet on a full page: same design, type scaled for a sheet instead of a roll.
        ` .doc.rc{max-width:180mm;font-size:14px} .rc table th,.rc table td,.rc .kv .k,.rc .kv .v{font-size:14px} .rc .store{font-size:19px} .rc .title{font-size:16px}`
      : `.doc{width:${width}mm;max-width:${width}mm}`
  }</style></head><body>${inner}</body></html>`;
}

/**
 * A receipt is as tall as its content, and `@page{size:72mm auto}` is not valid CSS (browsers drop
 * it, which is why a receipt used to land tiny at the top of an A4 sheet). So the height is measured
 * here and written into the page rule: one page, exactly one receipt.
 */
function pageStyleFor(doc: Document, paper: Paper): string {
  if (paper === "a4") return pageCss("a4");
  const el = doc.querySelector(".doc") as HTMLElement | null;
  const height = el ? pxToMm(el.getBoundingClientRect().height) : 297;
  // هامش أمان ٤ مم: الطول بالملّي مقرّب لأعلى، وطابعة الإيصالات بتسحب شوية ورق زيادة —
  // أحسن من إن آخر سطر ينزل ورقة لوحده.
  return pageCss(paper, Math.ceil(height + 4));
}

/** Opens the phone/computer print dialog (paired Bluetooth or Wi-Fi printers appear there). */
export function printHtml(inner: string) {
  const iframe = document.createElement("iframe");
  /**
   * **معاينة جوه البرنامج، مش حوار طباعة بيعلّق الشاشة** (٢٥ ديسمبر ٢٠٢٦، المراجع: «طباعة» كانت
   * بتجمّد التبويب ومفيش مخرج غير قفله). السبب إن الورقة كانت بتتطبع في iframe مخفي بحجم صفر،
   * والمتصفح بيفتح حواره المانع فوق صفحة مش شايفها — الصفحة بتفضل معلّقة والمستخدم مش عارف يعمل إيه.
   *
   * دلوقتي الورقة بتتعرض على الشاشة (نفس المستند اللي هيتطبع، بنفس مقاس الورق المختار)، وفوقها
   * زرارين: «طباعة» بيفتح حوار المتصفح لما هو يدوسه، و«إغلاق» بيرجّعه للفاتورة. الطباعة ما بتبدأش
   * لوحدها، فمفيش حوار بيظهر من غير طلب.
   */
  const nativePrint = isNativeApp();
  if (nativePrint) iframe.setAttribute("aria-hidden", "true");
  else iframe.setAttribute("title", t("معاينة الطباعة"));
  Object.assign(
    iframe.style,
    nativePrint
      ? { position: "fixed", width: "0", height: "0", border: "0", left: "0", bottom: "0" }
      : {
          position: "fixed",
          inset: "0",
          width: "100%",
          height: "100%",
          border: "0",
          background: "#fff",
          zIndex: "9999",
        },
  );
  if (!nativePrint) iframe.setAttribute("title", t("معاينة الطباعة"));
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(fullDoc(inner));
  doc.close();
  const go = async () => {
    // الخطوط الأول: الورق بيحمّل خطه من `/fonts.css`، وأول طبعة بعد فتح البرنامج كانت بتطلع بخط
    // النظام بمقاسات وتكسير سطور مختلف. مسار الكانفس كان بينتظر `fonts.ready` والمسار ده لأ.
    await doc.fonts?.ready;
    /**
     * **العرض الأول، وبعدين الطول** (٢٣ ديسمبر ٢٠٢٦): `.doc` من غير قواعد الورق بيفرد السطور على
     * ٧٢٠px، فالسطور بتتكسّر أقل والطول بيتقاس أقصر من الحقيقة — وآخر سطر («البضاعة المباعة…» في
     * الفاتورة، «الرصيد الحالي» في كشف الحساب) كان بينزل ورقة لوحده على ٥٨ مم. بنطبّق عرض الورق
     * والخط الأول، بنستنى رسمة واحدة، وبعدها بنقيس الطول ونكتب مقاس الصفحة بيه.
     */
    const layout = doc.createElement("style");
    layout.textContent = pageCss(getPaper());
    doc.head.appendChild(layout);
    await new Promise<void>((resolve) => {
      const raf = doc.defaultView?.requestAnimationFrame?.bind(doc.defaultView);
      if (raf) raf(() => resolve());
      else setTimeout(resolve, 50);
    });
    const style = doc.createElement("style");
    style.textContent = pageStyleFor(doc, getPaper());
    doc.head.appendChild(style);
    if (isNativeApp()) {
      // An Android WebView ignores window.print(); the app's own print window takes the document.
      const paper = getPaper();
      const el = doc.querySelector(".doc") as HTMLElement | null;
      const heightMm = el ? Math.ceil(pxToMm(el.getBoundingClientRect().height) + 2) : 297;
      const widthMm = paper === "a4" ? 210 : paper === "thermal58" ? 58 : 80;
      void nativeCall("printHtml", { html: `<!doctype html>${doc.documentElement.outerHTML}`, name: t("طباعة"), widthMm, heightMm }).catch(() => {
        toast.error(t("تعذر فتح الطباعة. جرّب «مشاركة PDF» وافتحه من التطبيق اللي عندك."));
      });
      setTimeout(() => iframe.remove(), 1000);
      return;
    }
    /**
     * **الشريط بره الورقة** (٢٥ ديسمبر ٢٠٢٦، المراجع: «طباعة» و«إغلاق» لازم يكونوا خارج مستند
     * الطباعة مش جواه). الشريط بقى عنصر في صفحة البرنامج فوق المعاينة، مش جوه الـiframe — فالورقة
     * اللي بتتطبع ما فيهاش أي زرار، مهما كانت قواعد الطباعة.
     */
    const bar = document.createElement("div");
    Object.assign(bar.style, {
      position: "fixed",
      top: "0",
      left: "0",
      right: "0",
      display: "flex",
      gap: "8px",
      justifyContent: "center",
      alignItems: "center",
      padding: "8px",
      background: "#1d7471",
      zIndex: "10000",
      fontFamily: "inherit",
      direction: getDir(),
    });
    const mkButton = (label: string, style: Partial<CSSStyleDeclaration>, onClick: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      Object.assign(b.style, {
        flex: "1",
        maxWidth: "170px",
        height: "40px",
        borderRadius: "10px",
        border: "0",
        background: "#fff",
        color: "#1d7471",
        fontWeight: "700",
        fontSize: "14px",
        fontFamily: "inherit",
        cursor: "pointer",
        ...style,
      } as Partial<CSSStyleDeclaration>);
      b.addEventListener("click", onClick);
      return b;
    };
    const closePreview = () => {
      bar.remove();
      iframe.remove();
    };
    bar.appendChild(mkButton(t("طباعة"), {}, () => iframe.contentWindow?.print()));
    bar.appendChild(mkButton(t("إغلاق"), { background: "transparent", color: "#fff", border: "1px solid rgba(255,255,255,.65)" }, closePreview));
    document.body.appendChild(bar);
    // الورقة تبدأ تحت الشريط، مش وراه.
    iframe.style.top = "56px";
    iframe.style.height = "calc(100% - 56px)";
    // شبكة أمان: المعاينة ما تفضلش مفتوحة على الشاشة لو المستخدم سابها.
    setTimeout(closePreview, 10 * 60_000);
    return;
  };
  // give fonts a moment to load, then wait for the logo and any other images before printing
  setTimeout(() => void waitForImages(doc).then(go), 600);
}

/**
 * Replaces every image with a copy of its own bytes before a canvas capture.
 *
 * A logo lives on the storage host, and a canvas cannot draw a cross-origin image it was not
 * allowed to read: the capture either drops it or leaves a black box where the shop's logo should
 * be. Reading the bytes once and inlining them removes the question. An image that still cannot be
 * read is removed, because a receipt with no logo reads better than one with a dark rectangle on it.
 */
async function inlineImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (!src || src.startsWith("data:")) return;
      // **الصورة اللي على الجهاز الأول، والشبكة بسقف** (٢٢ ديسمبر ٢٠٢٦، مينا: «المشاركة بتاخد
      // ٢٠ ثانية»). `await fetch(src)` كان بلا مهلة: لوجو مش متخزّن = المشاركة واقفة على نت ضعيف.
      const keptFirst = logoBytes.get(src);
      if (keptFirst) {
        img.src = keptFirst;
        await img.decode?.().catch(() => undefined);
        return;
      }
      try {
        const response = await withDeadline(fetch(src, { mode: "cors", credentials: "omit" }), 1_500);
        if (!response || !response.ok) throw new Error("logo did not arrive");
        const blob = await withDeadline(response.blob(), 1_500);
        if (!blob) throw new Error("logo bytes did not arrive");
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        img.src = dataUrl;
        await img.decode?.().catch(() => undefined);
      } catch {
        // The network did not give us the picture; the bytes kept on the phone still print it.
        const kept = logoBytes.get(src);
        if (kept) {
          img.src = kept;
          await img.decode?.().catch(() => undefined);
        } else {
          img.remove();
        }
      }
    }),
  );
}

/** Resolves when every image under root has loaded or failed (capped), so the logo is not missing from prints and PDF renders. */
function waitForImages(root: ParentNode, capMs = 5000): Promise<void> {
  const imgs = Array.from(root.querySelectorAll("img"));
  if (imgs.length === 0) return Promise.resolve();
  const each = imgs.map(
    (img) =>
      new Promise<void>((res) => {
        if (img.complete) return res();
        img.addEventListener("load", () => res(), { once: true });
        img.addEventListener("error", () => res(), { once: true });
      }),
  );
  return Promise.race([Promise.all(each).then(() => undefined), new Promise<void>((r) => setTimeout(r, capMs))]);
}

/**
 * Renders the document to a PNG data URL. The off-screen position lives on an outer
 * wrapper only; the captured node sits at 0,0 so the snapshot is not blank.
 */
/**
 * Widens the off-screen sheet until everything drawn on it fits inside it, and returns the width to
 * capture. A document is never cut off at the edge of the frame, whatever size the phone draws it at.
 */
function fitToContent(page: HTMLElement, base: number): number {
  let width = base;
  for (let pass = 0; pass < 2; pass++) {
    const box = page.getBoundingClientRect();
    let left = box.left;
    let right = box.right;
    page.querySelectorAll<HTMLElement>("*").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) return; // <style> and other boxes that draw nothing
      if (r.left < left) left = r.left;
      if (r.right > right) right = r.right;
    });
    const extra = Math.ceil(box.left - left) + Math.ceil(right - box.right);
    if (extra <= 0) break;
    width += extra;
    page.style.width = `${width}px`;
  }
  return width;
}

/** Where one printed sheet may end, measured on the laid-out document before it is a picture. */
type DocGeometry = {
  /** Bottom edge of every row and of the footer, in picture pixels. */
  cuts: number[];
  /** Height of the document header, drawn again at the top of every sheet after the first. */
  header: number;
  /** Height of the header plus the items column headings: a sheet that continues the items gets both. */
  head: number;
  /** Bottom of the items table, so a sheet knows whether it still carries item rows. */
  items: number;
  /** Blocks that must not be cut, such as the account summary. */
  atoms: Array<[number, number]>;
};

export async function renderDocImage(inner: string, size?: { pixelRatio?: number; quality?: number }): Promise<{ dataUrl: string; width: number; height: number } & DocGeometry> {
  const { toJpeg } = await import("html-to-image");
  const wrapper = document.createElement("div");
  Object.assign(wrapper.style, { position: "fixed", left: "-10000px", top: "0", width: `${paperWidthPx(getPaper())}px`, pointerEvents: "none" });
  const page = document.createElement("div");
  Object.assign(page.style, { width: `${paperWidthPx(getPaper())}px`, padding: "16px", background: "#ffffff", color: "#1f2d2d", fontFamily: '"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif' });
  page.setAttribute("dir", getDir());
  page.innerHTML = `<style>${PRINT_CSS}${pageCss(getPaper()).replace(/@page\{[^}]*\}/, "")}</style>${inner}`;
  page.className = "__pdf";
  wrapper.appendChild(page);
  document.body.appendChild(wrapper);
  try {
    // The same inlining the thermal capture does: a picture the canvas cannot read is dropped from
    // the shot, so the PDF lost the logo while the receipt kept it. Here the bytes are put into the
    // document first — from the network, or from the copy this phone already keeps.
    /**
     * **مفيش انتظار بلا سقف في مسار الـPDF** (٢٦ ديسمبر ٢٠٢٦، قياس: «مشاركة PDF» على vc364 وقف
     * ٢٥ ثانية على توست «بنجهّز ملف الفاتورة…» وطلع **٠ blob** — كان شغال على 1.9.342).
     *
     * `inlineImages` (بتنزّل صور الفاتورة) و`document.fonts.ready` ممكن ما يخلصوش أبدًا لو صورة
     * ما ردّتش أو الخط علّق — والحالة كانت بتفضل على التوست للأبد. الاتنين بقى لهم سقف: الملف
     * بيتولد باللي وصل، والمستخدم بياخد ورقته.
     */
    const slow = async (work: Promise<unknown>, ms: number, what: string): Promise<void> => {
      let done = false;
      await Promise.race([
        work.catch(() => undefined),
        new Promise((r) =>
          setTimeout(() => {
            if (done) return;
            /**
             * **السقف بيتسجّل، مش بيمرّ ساكت** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد): لو الصور أو الخطوط
             * ما وصلوش في الوقت، الملف بيطلع باللي وصل — وبنكتب في سجل الأخطاء عشان نعرف لو ده
             * بيتكرر على أجهزة المستخدمين.
             */
            void import("./boundary-log").then((m) => m.logBoundaryError(new Error(`PDF: ${what} لم توصل في ${ms}ms`), "pdf-render")).catch(() => undefined);
            r(undefined);
          }, ms),
        ),
      ]).finally(() => {
        done = true;
      });
    };
    await slow(inlineImages(page), 6000, "الصور");
    await slow(document.fonts?.ready ?? Promise.resolve(), 3000, "الخطوط");
    await waitForImages(page);
    // The sheet is the paper: if the drawing still needs more room than the paper gives it, the paper
    // grows for the shot. In RTL an overflow runs off the LEFT edge, outside the captured frame, so
    // the sheet itself has to widen — a wider crop would not bring it back.
    const width = fitToContent(page, paperWidthPx(getPaper()));
    const sheetHeight = Math.max(1, page.scrollHeight);
    // كانفس المتصفح بيسقط فوق ٣٢٧٦٧ بكسل: كشف حساب فوق ~٦٤٦ حركة كان بيطلع «تعذر إنشاء الملف».
    // النسبة بتنزل لحد ما الورقة تدخل في السقف، والورق نفسه ما بيتغيّرش.
    /**
     * **سقف للحجم في مسار الـPDF** (٢٢ ديسمبر ٢٠٢٦): كشف ١٣ صفحة طلع ٤٫١ ميجا صور، و`sharePdf` في
     * التطبيق بيبعت الملف base64 على الجسر — ٥٫٥ ميجا نص على عملية قريبة من حد الذاكرة. الشيت بيرجع
     * فشل، والزرار بيفتح واتساب بالكلام بس من غير الملف (وده اللي مينا شافه).
     */
    const cap = size?.pixelRatio ?? 2;
    const ratio = Math.min(cap, Math.max(0.2, 32000 / sheetHeight));
    const opts = { pixelRatio: ratio, backgroundColor: "#ffffff", quality: size?.quality ?? 0.92, width, height: sheetHeight };
    // first pass warms up fonts/images (Safari often returns an empty first frame)
    await toJpeg(page, opts).catch(() => undefined);
    const dataUrl = await toJpeg(page, opts);
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    // Measured here, while the document is still laid out: the picture cannot tell a row edge from
    // the middle of a row, and cutting there is what split a line of money between two sheets.
    const scale = img.height / Math.max(1, page.scrollHeight);
    const top = page.getBoundingClientRect().top;
    const bottomOf = (el: Element) => Math.round((el.getBoundingClientRect().bottom - top) * scale);
    const blockOf = (el: Element): [number, number] => [Math.round((el.getBoundingClientRect().top - top) * scale), bottomOf(el)];
    const head = page.querySelector(".hd");
    const columns = page.querySelector("table.items thead");
    const itemsTable = page.querySelector("table.items");
    const tail = page.querySelector(".tail");
    return {
      dataUrl,
      width: img.width,
      height: img.height,
      cuts: Array.from(page.querySelectorAll("table.items tbody tr, table.acc tbody tr, .ft")).map(bottomOf),
      header: head ? bottomOf(head) : 0,
      head: columns ? bottomOf(columns) : head ? bottomOf(head) : 0,
      items: itemsTable ? bottomOf(itemsTable) : 0,
      atoms: tail ? [blockOf(tail)] : [],
    };
  } finally {
    wrapper.remove();
  }
}

/**
 * Renders the document to a canvas exactly `widthPx` wide: the bitmap a thermal printer takes.
 *
 * The layout is drawn at `cssWidthPx` — the same 96dpi width the print dialog uses for this paper —
 * and then captured at a pixel ratio that lands on the printer's own dot count (576 dots for the
 * 72mm head of an 80mm roll, 384 for the 48mm head of a 58mm roll). So the receipt that goes to the
 * printer is the same drawing he already approved on paper, at printer resolution, edge to edge of
 * the print head.
 */
export async function renderDocCanvas(inner: string, widthPx: number, cssWidthPx: number): Promise<HTMLCanvasElement> {
  const { toCanvas } = await import("html-to-image");
  const ratio = widthPx / Math.max(1, cssWidthPx);
  const wrapper = document.createElement("div");
  Object.assign(wrapper.style, { position: "fixed", left: "-10000px", top: "0", width: `${cssWidthPx}px`, pointerEvents: "none" });
  const page = document.createElement("div");
  Object.assign(page.style, { width: `${cssWidthPx}px`, background: "#ffffff", color: "#000000", fontFamily: '"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif' });
  page.setAttribute("dir", getDir());
  page.className = "__pdf";
  // No side padding anywhere: the receipt runs to the edge of the print head, and the only white
  // left on the paper is the printer's own margin, which is narrower than the roll.
  page.innerHTML = `<style>${PRINT_CSS.replace(/body\{/, ".__pdf{")}.__pdf{padding:0;margin:0}.doc{width:100%;max-width:100%}</style>${inner}`;
  wrapper.appendChild(page);
  document.body.appendChild(wrapper);
  try {
    /**
     * **مفيش انتظار بلا سقف في مسار الـPDF** (٢٦ ديسمبر ٢٠٢٦، قياس: «مشاركة PDF» على vc364 وقف
     * ٢٥ ثانية على توست «بنجهّز ملف الفاتورة…» وطلع **٠ blob** — كان شغال على 1.9.342).
     *
     * `inlineImages` (بتنزّل صور الفاتورة) و`document.fonts.ready` ممكن ما يخلصوش أبدًا لو صورة
     * ما ردّتش أو الخط علّق — والحالة كانت بتفضل على التوست للأبد. الاتنين بقى لهم سقف: الملف
     * بيتولد باللي وصل، والمستخدم بياخد ورقته.
     */
    const slow = async (work: Promise<unknown>, ms: number, what: string): Promise<void> => {
      let done = false;
      await Promise.race([
        work.catch(() => undefined),
        new Promise((r) =>
          setTimeout(() => {
            if (done) return;
            /**
             * **السقف بيتسجّل، مش بيمرّ ساكت** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد): لو الصور أو الخطوط
             * ما وصلوش في الوقت، الملف بيطلع باللي وصل — وبنكتب في سجل الأخطاء عشان نعرف لو ده
             * بيتكرر على أجهزة المستخدمين.
             */
            void import("./boundary-log").then((m) => m.logBoundaryError(new Error(`PDF: ${what} لم توصل في ${ms}ms`), "pdf-render")).catch(() => undefined);
            r(undefined);
          }, ms),
        ),
      ]).finally(() => {
        done = true;
      });
    };
    await slow(inlineImages(page), 6000, "الصور");
    await slow(document.fonts?.ready ?? Promise.resolve(), 3000, "الخطوط");
    await waitForImages(page);
    const opts = { pixelRatio: ratio, backgroundColor: "#ffffff", width: cssWidthPx, height: page.scrollHeight };
    // One capture, not two: a receipt is a tall page and every capture is a full repaint, which is
    // what made printing feel slow. Safari used to need a warm-up pass; it is only repeated when the
    // first frame really did come back empty.
    let raw = await toCanvas(page, opts);
    if (!raw || raw.width < 2 || raw.height < 2) raw = await toCanvas(page, opts);
    const out = document.createElement("canvas");
    out.width = widthPx;
    out.height = Math.max(1, Math.round((raw.height / Math.max(1, raw.width)) * widthPx));
    const ctx = out.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(raw, 0, 0, out.width, out.height);
    return out;
  } finally {
    wrapper.remove();
  }
}

export type ShareResult = "shared" | "downloaded" | "cancelled" | "needs-tap" | "failed";

/** Builds an A4 PDF file from the document (JPEG pages keep it small enough for WhatsApp). */
export async function buildPdfFile(inner: string, fileName: string): Promise<File> {
  const [{ dataUrl, width, height, cuts, header, head, items, atoms }, { jsPDF }] = await Promise.all([renderDocImage(inner, PDF_SIZE), import("jspdf")]);
  const paper = getPaper();
  if (paper !== "a4") {
    // Receipt paper: one page as wide as the roll and as tall as the receipt.
    const w = paper === "thermal80" ? 204 : 136; // 72mm / 48mm printable, in points
    const h = Math.max((height * w) / width, 100);
    // jsPDF sorts `format` so the page is portrait unless it is told otherwise, so a short receipt -
    // one that is wider than it is tall, which is every voucher - came out with its width and height
    // swapped: the image was drawn 204 pt wide on a 177 pt page and the right edge fell off the paper.
    const roll = new jsPDF({ unit: "pt", format: [w, h], orientation: w > h ? "landscape" : "portrait", compress: true });
    roll.addImage(dataUrl, "JPEG", 0, 0, w, (height * w) / width);
    return new File([roll.output("blob")], fileName, { type: "application/pdf" });
  }
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgH = (height * pageW) / width;
  if (imgH <= pageH + 1) {
    pdf.addImage(dataUrl, "JPEG", 0, 0, pageW, imgH);
    return new File([pdf.output("blob")], fileName, { type: "application/pdf" });
  }
  // More than one sheet: the picture is cut on row edges, the summary block stays on one sheet, and
  // the document header is drawn again at the top of every sheet after the first.
  const pagePx = Math.max(1, Math.round((pageH * width) / pageW));
  // Room is kept for the taller band — the header plus the items column headings — so a sheet that
  // continues the items can carry both; a sheet that does not gets the shorter header.
  const sheets = paginate({ total: height, page: pagePx, header: Math.max(header, head), cuts, atoms });
  const source = await imageFrom(dataUrl);
  const sheetsDrawn = sheets.every((sheet, i) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = pagePx;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    let top = 0;
    // The column headings only belong on a sheet that still has item rows under them.
    const band = sheet.from < items ? Math.max(header, head) : header;
    if (sheet.header && band > 0) {
      ctx.drawImage(source, 0, 0, width, band, 0, 0, width, band);
      top = band;
    }
    const slice = Math.min(sheet.to - sheet.from, pagePx - top);
    ctx.drawImage(source, 0, sheet.from, width, slice, 0, top, width, slice);
    if (i > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, pageW, pageH);
    return true;
  });
  if (!sheetsDrawn) {
    // No canvas on this device: the old way still gives a file, even if a row can land on the fold.
    let y = 0;
    pdf.addImage(dataUrl, "JPEG", 0, y, pageW, imgH);
    while (imgH + y > pageH + 1) {
      y -= pageH;
      pdf.addPage();
      pdf.addImage(dataUrl, "JPEG", 0, y, pageW, imgH);
    }
  }
  return new File([pdf.output("blob")], fileName, { type: "application/pdf" });
}

function imageFrom(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = src;
  });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Opens the phone share sheet for the file, or downloads it where sharing files is unsupported.
 * "needs-tap": the browser wants a fresh tap (building the file took too long) — call again from a click.
 */
export async function shareOrDownloadFile(file: File): Promise<ShareResult> {
  if (isNativeApp()) {
    /**
     * **الفشل على أندرويد ما يسيبش المستخدم بإيد فاضية** (٣٠ ديسمبر ٢٠٢٦، مينا على 1.9.471: الزرار
     * «ولا أي حاجة خالص»). المسار ده بيحوّل الملف كله base64 (ملف ٦.٨٥ ميجا = ~٩ ميجا نص) ويبعته
     * على جسر التطبيق؛ لو الجسر رفض أو الجافا ما كتبتش الملف، كان بيطلع توست بس **ومفيش ملف**.
     * بقى: لو المشاركة فشلت، بنكتب الملف في «التنزيلات» من الجافا ونقول مكانه بالاسم — ولو دي
     * فشلت كمان، بننزّل بـ`a[download]` وبعدها بس نقول إن مفيش ملف.
     */
    let base64: string | null = null;
    try {
      base64 = await blobToBase64(file);
      await nativeCall("sharePdf", { base64, name: file.name, mime: file.type || "application/pdf", title: file.name });
      return "shared";
    } catch {
      /* بنكمل للخطة ب */
    }
    try {
      if (base64) {
        const saved = await nativeCallJson<{ path?: string }>("saveFile", { base64, name: file.name, mime: file.type || "application/gzip" });
        const where = saved?.path ?? "";
        toast.success(t(where ? "الملف اتحفظ في: {path}" : "الملف اتحفظ في التنزيلات", { path: where }), { duration: 20_000 });
        return "downloaded";
      }
    } catch {
      /* بنكمل للخطة ج */
    }
    /**
     * **ما نقولش «اتحفظ» واحنا مش عارفين**: WebView أندرويد بيتجاهل `a[download]`، فبدل ما نرجع
     * «downloaded» ونطمّن كدب، بنقول فشلت — والشاشة عندها سطر «آخر محاولة» بيعرض السبب ويفضل.
     */
    toast.error(t("مفيش ملف اتحفظ — المشاركة والحفظ على الموبايل فشلوا. جرّب تاني."), { duration: 20_000 });
    return "failed";
  }
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return "shared";
    } catch (e) {
      const name = (e as DOMException)?.name;
      /**
       * **الإلغاء ما يبقاش «فشلت»** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع: على سطح المكتب، المشاركة بتفتح
       * وتتقفل من غير مكان حفظ، فالبرنامج يقول «فشلت» ومفيش ملف — مع إن التحميل المباشر شغال
       * ومجرّب). لو المشاركة اتلغت أو رمت، بننزّل الملف بـ`a[download]` ونقول «اتنزّل في التنزيلات».
       * النسخة الاحتياطية هي الحماية الوحيدة للبيانات في الوضع المحلي؛ «مفيش ملف» مش إجابة.
       */
      if (name === "AbortError") {
        downloadFile(file);
        return "downloaded";
      }
      if (name === "NotAllowedError") return "needs-tap";
      /* other failures: fall through to download */
    }
  }
  downloadFile(file);
  return "downloaded";
}

/** Renders the document to a PDF and shares it (phone share sheet) or downloads it. */
/**
 * **«مشاركة PDF» بتطلع A4 دايمًا.** الافتراضي كان `undefined` → `paperOverride = null` → الورق
 * من إعداد الجهاز، فجهاز مظبوط على ٨٠مم كان بيصدّر **فاتورة كاملة على رول ٨٠مم** (أعمدة مضغوطة
 * وفوتر ناقص) واللي يستقبلها يفتحها على A4 فاضية من الجناب (١٨ ديسمبر ٢٠٢٦). الطباعة الحرارية
 * بتطلب المقاس بنفسها، فمسار الـPDF كله A4 إلا لو حد قال غير كده.
 */
export async function sharePdf(inner: string, fileName: string, paper: Paper = "a4"): Promise<{ result: ShareResult; file: File }> {
  paperOverride = paper;
  let file: File;
  try {
    file = await buildPdfFile(inner, fileName);
  } finally {
    paperOverride = null;
  }
  return { result: await shareOrDownloadFile(file), file };
}

/**
 * **حجم ورقة الـPDF** (٢٢ ديسمبر ٢٠٢٦): ١٫٢٥ بكسل/نقطة و٠٫٧ جودة — نفس الشكل على الشاشة والورق،
 * وحجم أقل بكتير. الرقم اللي بيهم: الملف بيتحول base64 ويمشي على جسر التطبيق، فكل ميجا زيادة في
 * الملف = ١٫٣ ميجا نص في الرام.
 */
const PDF_SIZE = { pixelRatio: 1.25, quality: 0.7 };

/** A PDF whose pages are already separate sheets (a long statement), one A4 page each. */
export async function sharePdfPages(inners: string[], fileName: string): Promise<{ result: ShareResult; file: File }> {
  if (inners.length <= 1) return sharePdf(inners[0] ?? "", fileName, "a4");
  paperOverride = "a4";
  let file: File;
  try {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    for (let i = 0; i < inners.length; i++) {
      // كل صفحة ورقة كاملة لوحدها: الرسم بيفضل صغير مهما طال الكشف، ومفيش كانفس واحد طويل.
      const { dataUrl, width, height } = await renderDocImage(inners[i] ?? "", PDF_SIZE);
      if (i > 0) pdf.addPage();
      const imgH = (height * pageW) / width;
      if (imgH <= pageH + 1) pdf.addImage(dataUrl, "JPEG", 0, 0, pageW, imgH);
      else pdf.addImage(dataUrl, "JPEG", 0, 0, pageW, pageH);
    }
    file = new File([pdf.output("blob")], fileName, { type: "application/pdf" });
  } finally {
    paperOverride = null;
  }
  return { result: await shareOrDownloadFile(file), file };
}

/**
 * ورقة الطلبية: نفس فكرة ورقة الفاتورة، بس بعنوان «طلبية» وبتاريخ التسليم وبلا خانات فلوس مدفوعة،
 * لأن الطلبية مش فاتورة. بتتطبع وبتتصدّر PDF من شاشة الطلبية بنفس مسار الطباعة بتاع البرنامج.
 */
export function orderHtml(
  info: { customerName: string; customerPhone?: string | null; deliveryDate?: string | null; notes?: string | null },
  items: InvoiceItem[],
  settings: AppSettings | null,
): string {
  const cur = currencyOf(settings);
  const money = (n: number | string) => `${latinDigits((Number(n) || 0).toFixed(2))}${cur ? ` ${cur}` : ""}`;
  const qty = (n: number | string) => (Number(n) % 1 === 0 ? String(Number(n)) : latinDigits(String(n)));
  const rows = items
    .map(
      (it, i) =>
        `<tr><td class="n">${i + 1}</td><td class="nm">${escapeHtml(it.product_name)}</td><td class="n">${qty(it.qty)}</td><td class="n">${money(it.price)}</td><td class="m">${money(it.total)}</td></tr>`,
    )
    .join("");
  const total = items.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
  return `<!doctype html><html dir="${getDir()}" lang="ar"><head><meta charset="utf-8"><title>${t("طلبية")}</title><style>
  *{box-sizing:border-box}body{font-family:"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif;margin:0;padding:16px;color:#1f2d2d;background:#fff}
  h2{margin:0 0 4px;color:#1d7471;font-size:20px}
  .muted{color:#5d6b6b;margin:2px 0;font-size:13px}
  table{width:100%;border-collapse:collapse;margin-top:12px;font-size:13px}
  th{background:#1d7471;color:#fff;padding:6px;border:1px solid #d9dede}
  td{padding:6px;border:1px solid #d9dede;text-align:center}
  td.nm{text-align:start}
  td.m{font-weight:700;white-space:nowrap}
  td.n{white-space:nowrap}
  tr.tot td{background:#f1f1f1;font-weight:700}
  .foot{margin-top:16px;text-align:center;color:#6b7777;font-size:12px}
  </style></head><body>
  <h2>${escapeHtml(shopName(settings))}</h2>
  <p class="muted">${t("طلبية")}${info.deliveryDate ? ` — ${t("التسليم")}: ${formatDate(info.deliveryDate)}` : ""}</p>
  <p class="muted">${t("العميل")}: ${escapeHtml(info.customerName || t("نقدي"))}${info.customerPhone ? ` — ${escapeHtml(info.customerPhone)}` : ""}</p>
  <table><thead><tr><th style="width:24px">#</th><th>${t("الصنف")}</th><th style="width:58px">${t("الكمية")}</th><th style="width:84px">${t("السعر")}</th><th style="width:96px">${t("الإجمالي")}</th></tr></thead>
  <tbody>${rows || `<tr><td colspan="5">${t("لا توجد بنود")}</td></tr>`}
  <tr class="tot"><td></td><td class="nm">${t("الإجمالي")}</td><td class="n">${totalQtyText(items)}</td><td></td><td class="m">${money(total)}</td></tr></tbody></table>
  ${info.notes ? `<p class="muted">${escapeHtml(info.notes)}</p>` : ""}
  <div class="foot">${escapeHtml(settings?.store_name || "")}</div>
  </body></html>`;
}
