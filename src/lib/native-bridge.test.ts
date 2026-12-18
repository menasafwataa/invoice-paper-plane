import { afterEach, describe, expect, it, vi } from "vitest";
import { blobToBase64, isNativeApp, nativeCall, openExternal } from "./native-bridge";

type FakeCap = {
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

function setCapacitor(cap: FakeCap | undefined) {
  (window as unknown as { Capacitor?: FakeCap | undefined }).Capacitor = cap;
}

afterEach(() => {
  setCapacitor(undefined);
  vi.restoreAllMocks();
});

describe("native-bridge", () => {
  it("is not native in a plain browser", () => {
    expect(isNativeApp()).toBe(false);
  });

  it("is native only when both the platform flag and nativePromise exist", () => {
    setCapacitor({ isNativePlatform: () => true });
    expect(isNativeApp()).toBe(false);
    setCapacitor({ isNativePlatform: () => false, nativePromise: async () => undefined });
    expect(isNativeApp()).toBe(false);
    setCapacitor({ isNativePlatform: () => true, nativePromise: async () => undefined });
    expect(isNativeApp()).toBe(true);
  });

  it("calls the plugin by name", async () => {
    const nativePromise = vi.fn().mockResolvedValue(undefined);
    setCapacitor({ isNativePlatform: () => true, nativePromise });
    await nativeCall("printHtml", { html: "<p>x</p>", name: "a4", widthMm: 210 });
    expect(nativePromise).toHaveBeenCalledWith("NativePrint", "printHtml", {
      html: "<p>x</p>",
      name: "a4",
      widthMm: 210,
    });
  });

  it("throws outside the app instead of silently doing nothing", async () => {
    await expect(nativeCall("sharePdf", {})).rejects.toThrow("not in the app");
  });

  it("opens a link in a new tab in the browser", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openExternal("https://wa.me/201000000000");
    expect(open).toHaveBeenCalledWith("https://wa.me/201000000000", "_blank", "noopener");
  });

  it("hands the link to the native opener in the app, and swallows a failure", async () => {
    const nativePromise = vi.fn().mockRejectedValue(new Error("NO_APP"));
    setCapacitor({ isNativePlatform: () => true, nativePromise });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openExternal("rawbt:base64,abc");
    expect(open).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(nativePromise).toHaveBeenCalledWith("NativePrint", "openUrl", {
        url: "rawbt:base64,abc",
      }),
    );
  });

  it("base64-encodes a blob in chunks", async () => {
    expect(await blobToBase64(new Blob(["hello"]))).toBe("aGVsbG8=");
    const big = new Blob([new Uint8Array(200_000).fill(65)]);
    const encoded = await blobToBase64(big);
    expect(encoded.length).toBeGreaterThan(200_000);
    expect(encoded.slice(0, 8)).toBe("QUFBQUFB");
  });
});
