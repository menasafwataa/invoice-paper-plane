/**
 * The few things the Android app can do that a WebView cannot (print, share a file, open another
 * app). They live in android-apk/native/NativePrintPlugin.java. In a browser none of this exists,
 * isNativeApp() is false, and every caller keeps its normal browser path.
 */
type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

function bridge(): CapacitorBridge | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
}

export function isNativeApp(): boolean {
  const cap = bridge();
  return !!cap?.isNativePlatform?.() && typeof cap.nativePromise === "function";
}

export async function nativeCall(
  method: "printHtml" | "sharePdf" | "openUrl",
  options: Record<string, unknown>,
): Promise<void> {
  const cap = bridge();
  if (!cap?.nativePromise) throw new Error("not in the app");
  await cap.nativePromise("NativePrint", method, options);
}

/** Opens a link in whatever app handles it. In a browser that is a new tab, as before. */
export function openExternal(url: string): void {
  if (isNativeApp()) {
    void nativeCall("openUrl", { url }).catch(() => undefined);
    return;
  }
  window.open(url, "_blank", "noopener");
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsArrayBuffer(blob);
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = await bytesOf(blob);
  let out = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(out);
}
