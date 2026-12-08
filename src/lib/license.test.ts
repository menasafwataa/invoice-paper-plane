import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLicense,
  daysLeft,
  deviceFingerprint,
  featureUnlocked,
  generateCode,
  hydrateLicense,
  isPaid,
  saveLicense,
  subscribeLicense,
  verifyCode,
} from "./license";

// jsdom's crypto has no subtle; the app runs in a real browser and in the Android WebView, where it does.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

/** Sets the stored raw device id the fingerprint is derived from. */
function device(raw: string) {
  localStorage.setItem("device-fp", raw);
}

describe("activation code", () => {
  beforeEach(() => {
    localStorage.clear();
    clearLicense();
  });

  it("accepts the code generated for this device, even typed lowercase with spaces", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    expect(fp).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const code = await generateCode("201227525066", "2027-12-05", fp);

    // The hyphens inside the expiry date must survive normalisation: stripping them rejected every code.
    const result = await verifyCode(`  ${code.toLowerCase()}  `);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.license.phone).toBe("201227525066");
      expect(result.license.expires).toBe("2027-12-05");
      expect(result.license.device).toBe(fp);
    }
  });

  it("rejects the same code on another device", async () => {
    device("web:test");
    const code = await generateCode("201227525066", "2027-12-05", await deviceFingerprint());

    device("web:other");
    const result = await verifyCode(code);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("جهاز تاني");
  });

  it("rejects an expired code and a tampered one", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const expired = await generateCode("201227525066", "2020-01-01", fp);
    const expiredResult = await verifyCode(expired);
    expect(expiredResult.ok).toBe(false);
    if (!expiredResult.ok) expect(expiredResult.reason).toContain("انتهت صلاحيته");

    const good = await generateCode("201227525066", "2027-12-05", fp);
    const tampered = good.slice(0, -1) + (good.endsWith("A") ? "B" : "A");
    expect((await verifyCode(tampered)).ok).toBe(false);
  });

  it("keeps a saved licence paid until its expiry, then free", async () => {
    device("web:test");
    saveLicense({ code: "c", expires: "2027-12-05", phone: "201227525066", device: "HH9AU-TQH2X" });
    expect(isPaid()).toBe(true);
    expect(featureUnlocked("cheques")).toBe(true);
    expect(daysLeft({ code: "c", expires: "2027-12-05", phone: "p", device: "d" })).toBeGreaterThan(
      300,
    );

    saveLicense({ code: "c", expires: "2020-01-01", phone: "201227525066", device: "HH9AU-TQH2X" });
    expect(isPaid()).toBe(false);
    expect(featureUnlocked("cheques")).toBe(false);
  });
});

/**
 * The phone itself: the two native plugins the app has (a durable licence store, and the Android id
 * the fingerprint is built from). The Android id does not live in the WebView, so wiping the WebView's
 * storage does not move it — which is the whole point of the fix.
 */
function installApp(ssaid = "test-ssaid"): { store: Map<string, string>; phone: { id: string } } {
  const store = new Map<string, string>();
  const phone = { id: ssaid };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    nativePromise: (plugin: string, method: string, options?: unknown) => {
      const arg = (options ?? {}) as { value?: string };
      if (plugin === "DeviceId" && method === "get") return Promise.resolve({ id: phone.id });
      if (plugin !== "LicenseStore") return Promise.resolve({});
      if (method === "get") return Promise.resolve({ value: store.get("license") ?? "" });
      if (method === "set") {
        store.set("license", arg.value ?? "");
        return Promise.resolve({});
      }
      if (method === "clear") {
        store.delete("license");
        return Promise.resolve({});
      }
      return Promise.resolve({});
    },
  };
  return { store, phone };
}

function removeApp(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

/** The activation code the buyer is sent, verified the way the app verifies it. */
async function paidFor(): Promise<{ code: string; license: Awaited<ReturnType<typeof verifyCode>> }> {
  const fp = await deviceFingerprint();
  const code = await generateCode("201227525066", "2027-12-05", fp);
  return { code, license: await verifyCode(code) };
}

describe("the licence survives an update", () => {
  let store: Map<string, string>;
  let phone: { id: string };

  beforeEach(() => {
    localStorage.clear();
    clearLicense();
    ({ store, phone } = installApp());
  });

  it("keeps a durable copy in the phone's own store, not only in the WebView", async () => {
    const { code, license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    expect(store.get("license")).toContain(code);
  });

  it("comes back after the WebView's storage is wiped", async () => {
    const { license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    // What an update that loses the WebView's storage looks like: the durable copy is all that is left.
    localStorage.clear();
    expect(isPaid()).toBe(false);

    await hydrateLicense();
    expect(isPaid()).toBe(true);
    expect(featureUnlocked("cheques")).toBe(true);
  });

  it("does not carry the paid version to another phone", async () => {
    const { license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    localStorage.clear();
    // A backup restored onto a different phone: the code is not for this one's fingerprint.
    phone.id = "another-phones-android-id";
    await hydrateLicense();
    expect(isPaid()).toBe(false);
  });

  it("writes the copy the app is using into the store when it is missing there", async () => {
    const { license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    store.clear();
    await hydrateLicense();
    expect(store.get("license")).toBeTruthy();
  });

  it("clears both copies when the activation is cancelled", async () => {
    const { license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    clearLicense();
    expect(store.has("license")).toBe(false);
    expect(localStorage.getItem("license")).toBeNull();
    expect(isPaid()).toBe(false);
  });

  it("tells the screens when the licence changes", async () => {
    let redraws = 0;
    const stop = subscribeLicense(() => {
      redraws += 1;
    });
    const { license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    expect(redraws).toBe(1);
    localStorage.clear();
    await hydrateLicense();
    expect(redraws).toBe(2);
    stop();
    clearLicense();
    expect(redraws).toBe(2);
  });

  it("still works on a phone with no native store at all", async () => {
    removeApp();
    const { license } = await paidFor();
    if (!license.ok) throw new Error(license.reason);
    saveLicense(license.license);
    expect(isPaid()).toBe(true);
    await hydrateLicense();
    expect(isPaid()).toBe(true);
  });
});
