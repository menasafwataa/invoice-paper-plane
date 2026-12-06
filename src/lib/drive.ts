import { blobToBase64, isNativeApp, nativeCall, nativeCallJson } from "./native-bridge";

/**
 * Google Drive backup. The Android app signs in once with the Google account that should hold the
 * copies, and then writes each backup into a folder called Almandoub in that Drive. In a browser
 * none of this exists, and the app keeps the file on the device and the share sheet.
 */

export interface DriveStatus {
  connected: boolean;
  email: string;
}

export async function driveStatus(): Promise<DriveStatus> {
  if (!isNativeApp()) return { connected: false, email: "" };
  try {
    return await nativeCallJson<DriveStatus>("driveStatus");
  } catch {
    return { connected: false, email: "" };
  }
}

export async function driveConnect(): Promise<DriveStatus> {
  if (!isNativeApp()) throw new Error("only in the app");
  return nativeCallJson<DriveStatus>("driveConnect");
}

export async function driveDisconnect(): Promise<void> {
  if (!isNativeApp()) return;
  await nativeCall("driveDisconnect", {});
}

export async function uploadToDrive(file: File): Promise<{ id: string; name: string; size: number }> {
  if (!isNativeApp()) throw new Error("only in the app");
  return nativeCallJson("driveUpload", {
    base64: await blobToBase64(file),
    name: file.name,
    mime: "application/gzip",
  });
}
