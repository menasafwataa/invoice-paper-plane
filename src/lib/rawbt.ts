import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { isNativeApp, nativeCall } from "@/lib/native-bridge";
/**
 * Handing the receipt to RawBT, for the printers a browser cannot reach.
 *
 * A phone print dialog cannot see a Bluetooth printer, and some printers will not take a BLE
 * connection from Chrome at all. RawBT is an Android app that prints to those printers over
 * Bluetooth Classic, and it accepts a print job through a link: the bytes are base64-encoded into
 * the link and RawBT sends them to the printer as they are.
 *
 * So the receipt we already draw as an ESC/POS raster is sent as-is. Same pixels, same layout, same
 * Arabic, because it is a picture rather than text through a printer code page.
 */

/** Where RawBT lives on the Play Store, for the case where the link opens and the app is not there. */
export const RAWBT_PACKAGE = "ru.a402d.rawbtprinter";

/** A link that big is asking for trouble in a browser address bar; the JPEG is the way back. */
export const MAX_LINK_CHARS = 600_000;

/** RawBT only exists on Android, so the button only offers it there. */
export function rawbtSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android/i.test(ua);
}

function toBinary(bytes: Uint8Array): string {
  let out = "";
  const step = 0x8000;
  for (let at = 0; at < bytes.length; at += step) {
    out += String.fromCharCode(...bytes.subarray(at, Math.min(at + step, bytes.length)));
  }
  return out;
}

/** Base64 of the printer bytes. Chunked so a long receipt does not blow the argument limit. */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") return btoa(toBinary(bytes));
  // No btoa (a plain Node test run): the same alphabet, by hand.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const triple = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += alphabet.charAt((triple >> 18) & 63) + alphabet.charAt((triple >> 12) & 63);
    out += b === undefined ? "=" : alphabet.charAt((triple >> 6) & 63);
    out += c === undefined ? "=" : alphabet.charAt(triple & 63);
  }
  return out;
}

export type RawbtLink = { ok: true; url: string } | { ok: false; reason: "too-big"; size: number };

/**
 * The link that opens RawBT with these bytes ready to print.
 *
 * The `intent:` form is used rather than the bare `rawbt:` scheme because it carries a fallback:
 * if RawBT is not installed, Chrome opens its Play Store page instead of doing nothing.
 */
export function rawbtLink(bytes: Uint8Array): RawbtLink {
  const base64 = bytesToBase64(bytes);
  if (base64.length > MAX_LINK_CHARS) return { ok: false, reason: "too-big", size: base64.length };
  return { ok: true, url: `intent:base64,${base64}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};end;` };
}

/** The same handoff, but with the receipt as a JPEG: smaller, for a receipt too tall for the link. */
export function rawbtImageLink(dataUrl: string): RawbtLink {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
  if (!base64) return { ok: false, reason: "too-big", size: 0 };
  if (base64.length > MAX_LINK_CHARS) return { ok: false, reason: "too-big", size: base64.length };
  return { ok: true, url: `intent:data:image/jpeg;base64,${base64}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};end;` };
}

/** Opens RawBT with the job loaded. A normal navigation, because that is what an intent link is. */
export function openRawbt(url: string): void {
  if (isNativeApp()) {
    // The WebView cannot follow an intent: link, so the app opens it the way Chrome would.
    void nativeCall("openUrl", { url }).catch((e: unknown) => {
      const noApp = String((e as { code?: string; message?: string } | null)?.code ?? e).includes("NO_APP");
      toast.error(noApp ? t("RawBT مش متسطّب على الموبايل. نزّله من Google Play الأول.") : t("تعذر فتح RawBT. حاول تاني."));
    });
    return;
  }
  window.location.href = url;
}
