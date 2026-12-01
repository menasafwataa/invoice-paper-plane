/**
 * Direct Bluetooth thermal printing (ESC/POS) for the installed Android app.
 *
 * This only works inside the native Android build (Capacitor) with a Bluetooth
 * serial plugin such as cordova-plugin-bluetooth-serial or
 * @capacitor-community/bluetooth-le paired with a thermal printer. On the web
 * (browser/PWA) it returns false and callers fall back to the system print
 * dialog, which already supports paired Bluetooth printers on Android.
 *
 * Everything here is best-effort: actual byte output to a specific printer
 * model can only be verified on a real device with the real printer.
 */

declare global {
  interface Window {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> };
  }
}

/** True when running as an installed native app (Capacitor), not in a browser tab. */
export function isNativeApp(): boolean {
  try {
    return typeof window !== "undefined" && !!window.Capacitor?.isNativePlatform?.();
  } catch {
    return false;
  }
}

/**
 * Tries to print raw text on the default paired Bluetooth thermal printer.
 * Returns false when native printing is unavailable so the caller falls back
 * to the browser print dialog.
 */
export async function printViaBluetooth(text: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const plugins = window.Capacitor?.Plugins ?? {};
    const bt = plugins["BluetoothSerial"] as
      | { connect?: (a: { address: string }) => Promise<void>; list?: () => Promise<Array<{ address: string; name: string }>>; write?: (a: { value: string }) => Promise<void> }
      | undefined;
    if (!bt?.list || !bt.connect || !bt.write) return false;
    const devices = await bt.list();
    const printer = devices?.[0];
    if (!printer) return false;
    await bt.connect({ address: printer.address });
    // ESC/POS: initialize, print text, feed and cut.
    await bt.write({ value: `\u001B@${text}\n\n\n\u001DVA` });
    return true;
  } catch {
    return false;
  }
}
