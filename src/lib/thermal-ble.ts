/**
 * Printing an invoice straight to a Bluetooth thermal printer from the browser.
 *
 * A phone's print dialog cannot see a Bluetooth printer: Android prints through print services, and
 * a Bluetooth thermal printer is not one. The browser can reach it directly over Bluetooth Low
 * Energy, which is what this module does: pick the printer once, remember it, and send the receipt
 * as an ESC/POS bitmap.
 *
 * Everything here is honest about failure. A print that does not happen must say which of these it
 * was, in words the shop owner can read, because that is how we find out what his printer accepts.
 */

export type Printer = {
  id: string;
  name: string;
  serviceUuid: string;
  charUuid: string;
  /** Roll width in mm: 80 is the usual portable, 58 the small one. Printable width is narrower. */
  widthMm: 58 | 80;
};

/** Why a print did not happen, in the terms the screen shows. */
export type PrintFailure =
  | "unsupported"
  | "cancelled"
  | "permission"
  | "connect"
  | "no-writable"
  | "write"
  | "not-saved"
  | "render";

const MESSAGES: Record<PrintFailure, string> = {
  unsupported: "المتصفح ده مش بيدعم الطباعة على البلوتوث. افتح البرنامج في كروم على أندرويد.",
  cancelled:
    "قايمة الأجهزة اتفتحت ومختارتيش جهاز. لو XP-P323B مش ظاهرة في القايمة خالص، يبقى الطابعة مش بتعلن عن نفسها كـ Bluetooth LE — الحل ساعتها RawBT أو كابل USB.",
  permission: "كروم رفض الوصول للبلوتوث. لازم تسمح للبرنامج بـ«الأجهزة القريبة» من إعدادات الموقع.",
  connect: "مقدرتش أوصل بالطابعة. اتأكد إنها شغالة وجنبك، ومش متوصلة بموبايل أو تطبيق تاني.",
  "no-writable": "الطابعة اتوصلت بس مش بتقبل أوامر الطباعة من المتصفح. دي طابعة بلوتوث قديم (Classic) غالبًا.",
  write: "الطابعة رفضت البيانات في النص. جرّب تقفلها وتفتحها، ولو تكرر يبقى محتاجة نوع أمر مختلف.",
  "not-saved": "الطابعة المحفوظة مش موجودة. دوس «تغيير الطابعة» واختارها تاني.",
  render: "مقدرتش أجهّز صورة الفاتورة. جرّب تاني، ولو تكرر استخدم «مشاركة PDF».",
};

export class ThermalPrintError extends Error {
  readonly kind: PrintFailure;
  readonly detail: string;

  constructor(kind: PrintFailure, detail = "") {
    super(MESSAGES[kind]);
    this.name = "ThermalPrintError";
    this.kind = kind;
    this.detail = detail;
  }
}

/** A line the screen can show as-is; the detail is for a screenshot, not for the sentence. */
export function failureText(error: unknown): string {
  if (error instanceof ThermalPrintError) return error.message;
  if (error instanceof Error) return error.message;
  return MESSAGES.write;
}

/**
 * The technical half of a failure: which stage stopped, the exact error the browser threw, and what
 * the printer said about itself. Shown small under the sentence so a screenshot of the phone carries
 * the cause, not just the symptom.
 */
export function failureDetail(error: unknown): string {
  if (error instanceof ThermalPrintError) return error.detail;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "";
}

// Services a thermal printer may expose. Chrome only lets the page touch services it asked for.
export const PRINTER_SERVICES = [
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "0000ffb0-0000-1000-8000-00805f9b34fb",
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ae30-0000-1000-8000-00805f9b34fb",
  "0000ff80-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "0000fe00-0000-1000-8000-00805f9b34fb",
];

/** The write side of the services above, most common first. */
export const PRINTER_WRITE_CHARS = [
  "0000ff02-0000-1000-8000-00805f9b34fb",
  "0000ff01-0000-1000-8000-00805f9b34fb",
  "0000ff10-0000-1000-8000-00805f9b34fb",
  "00002af1-0000-1000-8000-00805f9b34fb",
  "49535343-8841-43f4-a8d4-ecbe34729bb3",
  "0000fff2-0000-1000-8000-00805f9b34fb",
  "0000ffe1-0000-1000-8000-00805f9b34fb",
];

const STORAGE_KEY = "thermal-printer";

/** Dots across the print head at 203dpi: 72mm of an 80mm roll, 48mm of a 58mm roll. */
export function headDots(widthMm: 58 | 80): number {
  return widthMm === 80 ? 576 : 384;
}

/** The widest the ink reaches, in mm: the roll is wider than the head. */
export function printableMm(widthMm: 58 | 80): number {
  return widthMm === 80 ? 72 : 48;
}

export function bleSupported(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

export function savedPrinter(): Printer | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Printer>;
    if (!p.id || !p.charUuid || !p.serviceUuid) return null;
    return { id: p.id, name: p.name ?? "", serviceUuid: p.serviceUuid, charUuid: p.charUuid, widthMm: p.widthMm === 58 ? 58 : 80 };
  } catch {
    return null;
  }
}

export function savePrinter(p: Printer): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* private mode: the printer is picked again next time */
  }
}

export function forgetPrinter(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

type GattCharacteristic = {
  uuid: string;
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithResponse: (v: Uint8Array) => Promise<void>;
  writeValueWithoutResponse?: (v: Uint8Array) => Promise<void>;
};
type GattService = { uuid: string; getCharacteristics: () => Promise<GattCharacteristic[]> };
type GattServer = { connected: boolean; connect: () => Promise<GattServer>; getPrimaryServices: () => Promise<GattService[]>; disconnect: () => void };
type BluetoothDevice = { id: string; name?: string; gatt?: { connect: () => Promise<GattServer>; disconnect?: () => void; connected?: boolean } };
type BluetoothLike = {
  requestDevice: (o: { acceptAllDevices?: boolean; optionalServices?: string[] }) => Promise<BluetoothDevice>;
  getDevices?: () => Promise<BluetoothDevice[]>;
};

function bluetooth(): BluetoothLike {
  const bt = (navigator as unknown as { bluetooth?: BluetoothLike }).bluetooth;
  if (!bt) throw new ThermalPrintError("unsupported");
  return bt;
}

/** Which failure a thrown DOMException means. Kept separate so it can be tested. */
export function classifyError(error: unknown): PrintFailure {
  const name = (error as { name?: string } | null)?.name ?? "";
  const text = String((error as { message?: string } | null)?.message ?? "");
  if (/permissions policy/i.test(text)) return "permission";
  switch (name) {
    case "NotFoundError":
      return "cancelled";
    case "SecurityError":
    case "NotAllowedError":
      return "permission";
    case "NetworkError":
    case "AbortError":
      return "connect";
    case "NotSupportedError":
      return "unsupported";
    default:
      return "write";
  }
}

/** Where in the sequence a print stopped: the picker, the GATT connect, the service search, or a write. */
export type PrintStage = "pick" | "connect" | "services" | "characteristics" | "write";

type Context = { stage: PrintStage; device?: BluetoothDevice; services?: string[]; chars?: string[] };

/** One line that says where it stopped and what the printer looked like, for a screenshot. */
export function contextLine(context: Context): string {
  const parts = [`stage=${context.stage}`];
  if (context.device) parts.push(`device=${context.device.name || "(no name)"} id=${context.device.id}`);
  if (context.services) parts.push(`services=${context.services.length ? context.services.join(",") : "none"}`);
  if (context.chars) parts.push(`writable=${context.chars.length ? context.chars.join(",") : "none"}`);
  return parts.join(" ");
}

function wrap(error: unknown, context?: Context): ThermalPrintError {
  const line = context ? contextLine(context) : "";
  if (error instanceof ThermalPrintError) {
    return line ? new ThermalPrintError(error.kind, [error.detail, line].filter(Boolean).join(" | ")) : error;
  }
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return new ThermalPrintError(classifyError(error), [detail, line].filter(Boolean).join(" | "));
}

/** A connect that never answers is a failure too: it must not leave the button spinning forever. */
const CONNECT_TIMEOUT_MS = 12_000;
const DISCOVERY_TIMEOUT_MS = 8_000;

function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => ThermalPrintError): Promise<T> {
  return Promise.race([work, new Promise<T>((_, reject) => setTimeout(() => reject(onTimeout()), ms))]);
}

/** Finds the characteristic the page can write to, preferring the usual printer ones. */
export function pickWriteCharacteristic(services: GattService[], chars: GattCharacteristic[]): GattCharacteristic | null {
  const writable = chars.filter((c) => c.properties.write || c.properties.writeWithoutResponse);
  if (writable.length === 0) return null;
  for (const uuid of PRINTER_WRITE_CHARS) {
    const found = writable.find((c) => c.uuid === uuid);
    if (found) return found;
  }
  // otherwise the first writable one on a service that looks like a printer
  const onPrinterService = writable.find((c) => services.some((s) => PRINTER_SERVICES.includes(s.uuid) && s.uuid === c.uuid));
  return onPrinterService ?? writable[0] ?? null;
}

async function connectOnce(device: BluetoothDevice): Promise<{ server: GattServer; serviceUuid: string; char: GattCharacteristic }> {
  if (!device.gatt) throw new ThermalPrintError("connect", `stage=connect device has no GATT | device=${device.name || "(no name)"} id=${device.id}`);
  let stage: PrintStage = "connect";
  try {
    const server = await withTimeout(device.gatt.connect(), CONNECT_TIMEOUT_MS, () => new ThermalPrintError("connect", `connect did not answer within ${CONNECT_TIMEOUT_MS}ms`));
    stage = "services";
    const services = (await withTimeout(server.getPrimaryServices(), DISCOVERY_TIMEOUT_MS, () => new ThermalPrintError("no-writable", `service discovery did not answer within ${DISCOVERY_TIMEOUT_MS}ms`))) ?? [];
    const serviceUuids = services.map((s) => s.uuid);
    stage = "characteristics";
    const chars: GattCharacteristic[] = [];
    for (const service of services) {
      try {
        const list = (await service.getCharacteristics()) ?? [];
        chars.push(...list);
      } catch {
        /* a service the page cannot read: skip it, another one may be the printer */
      }
    }
    const writable = chars.filter((c) => c.properties.write || c.properties.writeWithoutResponse).map((c) => c.uuid);
    const char = pickWriteCharacteristic(services, chars);
    if (!char) {
      // Connected, but the printer offers nothing to write to: this is the Classic-only shape.
      throw new ThermalPrintError("no-writable", `connected, no writable characteristic | ${contextLine({ stage, device, services: serviceUuids, chars: writable })}`);
    }
    const serviceUuid = services.find((s) => s.uuid)?.uuid ?? "";
    return { server, serviceUuid, char };
  } catch (error) {
    throw wrap(error, { stage, device });
  }
}

/**
 * One retry. Android's Bluetooth stack fails the first connect often (GATT error 133) when the
 * printer is still held by the previous connection, and a clean disconnect plus a moment's pause
 * usually gets through on the second try.
 */
async function connect(device: BluetoothDevice, attempts = 2): Promise<{ server: GattServer; serviceUuid: string; char: GattCharacteristic }> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await connectOnce(device);
    } catch (error) {
      last = error;
      if (error instanceof ThermalPrintError && (error.kind === "no-writable" || error.kind === "unsupported")) throw error;
      try {
        device.gatt?.disconnect?.();
      } catch {
        /* nothing to disconnect */
      }
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  throw wrap(last);
}

/**
 * Opens Chrome's device picker, connects, and remembers the printer.
 * Must be called straight from a tap: the picker needs the user gesture.
 */
export async function pickPrinter(widthMm: 58 | 80): Promise<Printer> {
  const bt = bluetooth();
  let device: BluetoothDevice;
  try {
    device = await bt.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
  } catch (error) {
    throw wrap(error, { stage: "pick" });
  }
  let connected: Awaited<ReturnType<typeof connect>>;
  try {
    connected = await connect(device);
  } catch (error) {
    throw wrap(error, { stage: "connect", device });
  }
  const printer: Printer = {
    id: device.id,
    name: device.name ?? "",
    serviceUuid: connected.serviceUuid,
    charUuid: connected.char.uuid,
    widthMm,
  };
  savePrinter(printer);
  return printer;
}

/** Reconnects to the saved printer without a picker, when the browser still remembers permission. */
async function openSaved(printer: Printer): Promise<GattCharacteristic> {
  const bt = bluetooth();
  if (!bt.getDevices) throw new ThermalPrintError("not-saved");
  let devices: BluetoothDevice[] = [];
  try {
    devices = await bt.getDevices();
  } catch {
    throw new ThermalPrintError("not-saved");
  }
  const device = devices.find((d) => d.id === printer.id);
  if (!device) throw new ThermalPrintError("not-saved");
  const connected = await connect(device);
  return connected.char;
}

/** ESC/POS: init, then a 1-bit raster of the image, then feed and a partial cut. */
export function escPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const W = canvas.width;
  const H = canvas.height;
  const context = canvas.getContext("2d");
  if (!context) throw new ThermalPrintError("render");
  const px = context.getImageData(0, 0, W, H).data;
  const bytesPerRow = Math.ceil(W / 8);
  const raster = new Uint8Array(bytesPerRow * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const lum = (px[i] ?? 0) * 0.299 + (px[i + 1] ?? 0) * 0.587 + (px[i + 2] ?? 0) * 0.114;
      if ((px[i + 3] ?? 0) > 40 && lum < 128) {
        const at = y * bytesPerRow + (x >> 3);
        raster[at] = (raster[at] ?? 0) | (0x80 >> (x & 7));
      }
    }
  }
  const head = [0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, H & 0xff, (H >> 8) & 0xff];
  const tail = [0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00];
  const out = new Uint8Array(head.length + raster.length + tail.length);
  out.set(head, 0);
  out.set(raster, head.length);
  out.set(tail, head.length + raster.length);
  return out;
}

/** One plain text receipt line set, for a printer that takes text but not bitmaps. */
export function escPosText(text: string): Uint8Array {
  const bytes = [0x1b, 0x40, 0x1b, 0x61, 0x01];
  for (let i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i) & 0xff);
  bytes.push(0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00);
  return new Uint8Array(bytes);
}

/** Bluetooth packets are small, so the stream is cut into pieces the printer can take. */
export function chunkBytes(bytes: Uint8Array, size: number): Uint8Array[] {
  const step = Math.max(1, Math.floor(size));
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += step) out.push(bytes.slice(at, Math.min(at + step, bytes.length)));
  return out;
}

async function writeAll(char: GattCharacteristic, bytes: Uint8Array): Promise<void> {
  const withoutResponse = Boolean(char.properties.writeWithoutResponse && char.writeValueWithoutResponse);
  let size = 180;
  const pieces = chunkBytes(bytes, size);
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    try {
      if (withoutResponse) await char.writeValueWithoutResponse!(piece);
      else await char.writeValueWithResponse(piece);
    } catch (error) {
      // Some printers only take small packets with a response: fall back once, then give up.
      if (size > 20) {
        size = 20;
        const retry = chunkBytes(bytes.slice(i * 180), size);
        for (const small of retry) {
          try {
            await char.writeValueWithResponse(small);
          } catch (second) {
            throw wrap(second);
          }
        }
        return;
      }
      throw wrap(error, { stage: "write" });
    }
  }
}

/** Prints one page of the invoice to the saved printer. */
export async function printCanvasToSaved(canvas: HTMLCanvasElement, printer: Printer): Promise<void> {
  const char = await openSaved(printer);
  await writeAll(char, escPosRaster(canvas));
}
