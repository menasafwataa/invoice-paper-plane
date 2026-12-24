/**
 * The receipt printer he picked, printed straight from the phone.
 *
 * The APK has no Web Bluetooth and Android's print dialog cannot see a Bluetooth printer, so the
 * native side (android-apk/native/ReceiptPrinterPlugin.java) talks to the printer itself, on any of
 * the three connections a shop actually has:
 *
 *   - Bluetooth Classic SPP (Xprinter and every cheap 58/80mm ESC/POS printer)
 *   - Network by IP and the raw port 9100
 *   - USB over OTG
 *
 * The document is still drawn and captured as a bitmap in the web app, so Arabic prints as pixels
 * instead of through a printer code page. This module only chooses where the bytes go and turns a
 * failure into a sentence he can act on.
 */
import { t } from "@/lib/i18n";

export type PrinterKind = "bt" | "lan" | "usb";
export type WidthMm = 58 | 80;

type Base = { name: string; widthMm: WidthMm };
export type SavedPrinter =
  | (Base & { kind: "bt"; address: string })
  | (Base & { kind: "lan"; host: string; port: number })
  // أندرويد بيدي deviceId جديد كل مرة الكابل يتفصل ويتوصل؛ vendorId/productId هما الثابتين.
  | (Base & { kind: "usb"; deviceId: number; vendorId?: number; productId?: number });

export type BtDevice = { name: string; address: string };
export type UsbDevice = { deviceId: number; name: string; vendorId: number; productId: number; granted: boolean };

const KEY = "receipt-printer";

type Cap = {
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

function cap(): Cap | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: Cap }).Capacitor;
}

/** True only in the installed Android app: a browser has its own Bluetooth and print paths. */
export function printerNativeSupported(): boolean {
  const c = cap();
  return !!c?.isNativePlatform?.() && typeof c.nativePromise === "function";
}

export type PrinterFailure =
  | "unsupported"
  | "off"
  | "permission"
  | "none"
  | "notpaired"
  | "connect"
  | "timeout"
  | "write"
  | "data"
  | "network"
  | "usb";

const MESSAGES: Record<PrinterFailure, string> = {
  unsupported: "الطباعة من البرنامج للطابعة مش متاحة في النسخة دي.",
  off: "البلوتوث مقفول. افتحه من إعدادات الموبايل وجرب تاني.",
  permission: "البرنامج محتاج صلاحية البلوتوث. وافق عليها من النافذة اللي هتظهر وجرب تاني.",
  none: "مفيش طابعة متختارة. اختارها من الإعدادات → طابعة الإيصالات.",
  notpaired: "الطابعة مش مقترنة بالموبايل. اقترنها الأول من إعدادات البلوتوث في الموبايل، وبعدين اختارها من الإعدادات → طابعة الإيصالات.",
  connect: "مقدرتش أوصل بالطابعة. اتأكد إنها شغالة وجنبك ومش متوصلة بجهاز أو تطبيق تاني.",
  timeout: "الطابعة مش بترد. اتأكد إنها شغالة ومش موصولة بجهاز أو تطبيق تاني، وقرّب منها وجرب تاني.",
  write: "الطابعة قطعت الاتصال في نص الطباعة. شوف ورقها وبطاريتها وجرب تاني.",
  data: "الإيصال طويل زيادة على الطابعة. جرّب تطبعه على صفحتين.",
  network: "مقدرتش أوصل للطابعة على الشبكة. اتأكد إن الموبايل على نفس الواي فاي وإن الـ IP صح.",
  usb: "الطابعة الـ USB مش متوصلة أو مش مسموح للبرنامج يكتب عليها. افصلها ورجع وصّلها وجرب.",
};

export class PrinterError extends Error {
  code: PrinterFailure;
  constructor(code: PrinterFailure, message?: string) {
    super(message || code);
    this.name = "PrinterError";
    this.code = code;
  }
}

function failureOf(error: unknown): PrinterFailure {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (raw.includes("BT_OFF")) return "off";
  if (raw.includes("BT_NO_PERMISSION")) return "permission";
  if (raw.includes("BT_UNSUPPORTED")) return "unsupported";
  if (raw.includes("BT_NO_DEVICE")) return "none";
  if (raw.includes("BT_NOT_PAIRED")) return "notpaired";
  if (raw.includes("BT_CONNECT_TIMEOUT")) return "timeout";
  if (raw.includes("BT_CONNECT_FAILED")) return "connect";
  if (raw.includes("BT_WRITE_FAILED")) return "write";
  if (raw.includes("BT_EMPTY")) return "data";
  if (raw.includes("NET_CONNECT_FAILED") || raw.includes("NET_WRITE_FAILED")) return "network";
  if (raw.includes("USB_")) return "usb";
  return "connect";
}

/** The sentence to show for a failure, in words he can act on. */
export function printerMessage(error: unknown): string {
  if (error instanceof PrinterError) return MESSAGES[error.code];
  return MESSAGES[failureOf(error)];
}

async function call<T>(method: string, options?: Record<string, unknown>): Promise<T> {
  const c = cap();
  if (!c?.nativePromise) throw new PrinterError("unsupported");
  try {
    return (await c.nativePromise("ReceiptPrinter", method, options ?? {})) as T;
  } catch (error) {
    throw new PrinterError(failureOf(error), error instanceof Error ? error.message : String(error));
  }
}

export async function printerStatus(): Promise<{ supported: boolean; enabled: boolean; permission: string }> {
  return call("status");
}

/** Printers already paired in Android's own Bluetooth settings. */
export async function bluetoothPrinters(): Promise<BtDevice[]> {
  const res = await call<{ devices?: BtDevice[] }>("btList");
  return (res?.devices ?? []).filter((d) => !!d.address);
}

/** Printers plugged into the phone's USB port. */
export async function usbPrinters(): Promise<UsbDevice[]> {
  const res = await call<{ devices?: UsbDevice[] }>("usbList");
  return res?.devices ?? [];
}

/** Android asks the user once per USB device before an app may write to it. */
export async function askUsbPermission(deviceId: number): Promise<boolean> {
  const res = await call<{ granted?: boolean }>("usbRequest", { deviceId });
  return !!res?.granted;
}

/**
 * **«البلوتوث مقفول» بقت سؤال، مش رسالة** (٢٢ ديسمبر ٢٠٢٦، مينا: بيقف يطبع ويقولي افتحه من الإعدادات).
 *
 * أندرويد عنده نافذة بتسأل المستخدم «تشغّل البلوتوث؟» — بنفتحها من هنا بدل ما نبعته لإعدادات
 * الموبايل. لو وافق، الطباعة بتكمل لوحدها؛ ولو رفض، الرسالة اللي هو شايفها بتفضل زي ما هي.
 */
export async function askBluetoothOn(): Promise<boolean> {
  try {
    const res = await call<{ enabled?: boolean }>("requestEnable");
    return !!res?.enabled;
  } catch {
    return false;
  }
}

/**
 * **أقصى وقت للطبعة الواحدة** (٢٤ ديسمبر ٢٠٢٦). الطباعة كانت بتفضل مستنية للأبد لما الطابعة تكون
 * مشتركة مع جهاز تاني أو مقفولة: `BluetoothSocket.connect()` في النيتف من غير مهلة، والواجهة
 * بتفضل على «بيطبع» ومفيش رسالة. المهلة دي بتضمن إنه يقول له حاجة في كل الحالات.
 */
export const PRINT_DEADLINE_MS = 20_000;

/**
 * The work, or a clear failure after `ms`. On a timeout the native socket is closed first: a socket
 * still stuck in `connect()` would make the next attempt fail too.
 */
async function withDeadline<T>(work: Promise<T>, ms: number = PRINT_DEADLINE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void call("disconnect").catch(() => undefined);
      reject(new PrinterError("timeout"));
    }, ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Sends the ESC/POS bytes to whichever printer he picked. */
export async function sendToPrinter(printer: SavedPrinter, bytes: Uint8Array): Promise<void> {
  const data = toBase64(bytes);
  if (printer.kind === "bt") {
    try {
      await withDeadline(call("btPrint", { data, address: printer.address }));
    } catch (error) {
      // البلوتوث مقفول: بنسأله يشغّله مرة واحدة، ولو شغّله بنطبع على طول.
      if (failureOf(error) !== "off") throw error;
      if (!(await askBluetoothOn())) throw error;
      await withDeadline(call("btPrint", { data, address: printer.address }));
    }
    return;
  }
  if (printer.kind === "lan") {
    await withDeadline(call("tcpPrint", { data, host: printer.host, port: printer.port || 9100 }));
    return;
  }
  await withDeadline(call("usbPrint", { data, deviceId: await usbTarget(printer) }));
}

/**
 * The USB device to write to right now, and its permission asked here.
 *
 * The saved `deviceId` dies with the cable: Android hands out a new one on every re-plug, so a saved
 * printer stopped printing after a disconnect with «الطابعة مش متوصلة». The vendor/product ids do
 * not change, so the printer is found by those, and Android's one-time permission is requested from
 * the print path itself instead of only from the settings screen.
 */
async function usbTarget(printer: Extract<SavedPrinter, { kind: "usb" }>): Promise<number> {
  let list: UsbDevice[] = [];
  try {
    list = await usbPrinters();
  } catch {
    /* the list is unavailable: the stored id is the only answer there is */
  }
  const found =
    (printer.vendorId !== undefined && printer.productId !== undefined
      ? list.find((d) => d.vendorId === printer.vendorId && d.productId === printer.productId)
      : undefined) ?? list.find((d) => d.deviceId === printer.deviceId);
  if (!found) return printer.deviceId;
  if (!found.granted) {
    try {
      await askUsbPermission(found.deviceId);
    } catch {
      /* the print itself will say what went wrong */
    }
  }
  return found.deviceId;
}

export function savedPrinterConfig(): SavedPrinter | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as SavedPrinter;
    if (!p || (p.kind !== "bt" && p.kind !== "lan" && p.kind !== "usb")) return null;
    const widthMm: WidthMm = p.widthMm === 58 ? 58 : 80;
    if (p.kind === "bt") return p.address ? { kind: "bt", address: p.address, name: p.name || "", widthMm } : null;
    if (p.kind === "lan") return p.host ? { kind: "lan", host: p.host, port: Number(p.port) || 9100, name: p.name || "", widthMm } : null;
    return typeof p.deviceId === "number"
      ? {
          kind: "usb",
          deviceId: p.deviceId,
          name: p.name || "",
          widthMm,
          ...(typeof (p as { vendorId?: unknown }).vendorId === "number" ? { vendorId: (p as { vendorId: number }).vendorId } : {}),
          ...(typeof (p as { productId?: unknown }).productId === "number" ? { productId: (p as { productId: number }).productId } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

export function rememberPrinter(printer: SavedPrinter): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(printer));
  } catch {
    // A phone with no storage still prints; it just asks again next time.
  }
}

export function forgetPrinterConfig(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored, nothing to forget.
  }
}

export function printerLabel(printer: SavedPrinter): string {
  const where = printer.kind === "bt" ? printer.address : printer.kind === "lan" ? `${printer.host}:${printer.port}` : `USB ${printer.deviceId}`;
  return `${printer.name || where} — ${printer.widthMm} ${t("مم")}`;
}

/** Bytes to base64 in chunks, so a long receipt does not blow the argument limit. */
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) out += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(out);
}
