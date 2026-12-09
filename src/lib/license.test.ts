import { execFileSync } from "node:child_process";
import { generateKeyPairSync, webcrypto } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLicense,
  daysLeft,
  deviceFingerprint,
  featureUnlocked,
  hydrateLicense,
  isPaid,
  saveLicense,
  setPublicKeyForTests,
  verifyCodeWith,
  LICENSE_PUBLIC_KEY_B64,
  subscribeLicense,
  verifyCode,
} from "./license";

// jsdom's crypto has no subtle; the app runs in a real browser and in the Android WebView, where it does.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

/**
 * A throwaway key made for the test run. The real private key is never in the repo: the generator
 * script is run against this temporary file, exactly as it is run for a customer.
 */
const dir = mkdtempSync(join(tmpdir(), "lic-"));
const keyFile = join(dir, "test-private.pem");
const pair = generateKeyPairSync("ed25519");
writeFileSync(keyFile, pair.privateKey.export({ format: "pem", type: "pkcs8" }));
const TEST_PUB = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
const otherPair = generateKeyPairSync("ed25519");
const otherKey = join(dir, "other-private.pem");
writeFileSync(otherKey, otherPair.privateKey.export({ format: "pem", type: "pkcs8" }));

function generateCode(phone: string, expires: string, fp: string, key = keyFile): string {
  return execFileSync("node", ["android-apk/tools/license-code.mjs", "--key", key, phone, expires, fp], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** Sets the stored raw device id the fingerprint is derived from. */
function device(raw: string) {
  localStorage.setItem("device-fp", raw);
}

describe("activation code", () => {
  beforeEach(() => {
    localStorage.clear();
    clearLicense();
    setPublicKeyForTests(TEST_PUB);
  });

  it("accepts the code generated for this device, even typed lowercase with spaces", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    expect(fp).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const code = generateCode("201227525066", "2027-12-05", fp);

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
    const code = generateCode("201227525066", "2027-12-05", await deviceFingerprint());

    device("web:other");
    const result = await verifyCode(code);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("جهاز تاني");
  });

  it("rejects an expired code and a tampered one", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const expired = generateCode("201227525066", "2020-01-01", fp);
    const expiredResult = await verifyCode(expired);
    expect(expiredResult.ok).toBe(false);
    if (!expiredResult.ok) expect(expiredResult.reason).toContain("انتهت صلاحيته");

    const good = generateCode("201227525066", "2027-12-05", fp);
    // Flip a character in the middle: the last base32 character of a 64-byte signature carries
    // unused bits, so changing only that one can still decode to the same signature.
    const mid = good.length - 20;
    const tampered = good.slice(0, mid) + (good[mid] === "A" ? "B" : "A") + good.slice(mid + 1);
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
  const code = generateCode("201227525066", "2027-12-05", fp);
  return { code, license: await verifyCode(code) };
}

describe("the licence survives an update", () => {
  let store: Map<string, string>;
  let phone: { id: string };

  beforeEach(() => {
    localStorage.clear();
    clearLicense();
    setPublicKeyForTests(TEST_PUB);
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


describe("the licence cannot be forged from the app", () => {
  beforeEach(() => {
    localStorage.clear();
    clearLicense();
    setPublicKeyForTests(TEST_PUB);
  });

  it("carries only a public key: nothing in the source can sign", () => {
    const src = readFileSync("src/lib/license.ts", "utf8");
    expect(src).not.toMatch(/createHmac|importKey|almandoub-2026-license|PRIVATE KEY/);
    expect(src).not.toMatch(/\bsignAsync\b|\bsign\(/);
  });

  it("rejects a code signed by some other key", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const forged = generateCode("201227525066", "2030-01-01", fp, otherKey);
    const r = await verifyCode(forged);
    expect(r.ok).toBe(false);
  });

  it("rejects a change of date, phone or version", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const good = generateCode("201227525066", "2027-12-05", fp);
    expect((await verifyCode(good)).ok).toBe(true);
    expect((await verifyCode(good.replace("2027-12-05", "2030-12-05"))).ok).toBe(false);
    expect((await verifyCode(good.replace("201227525066", "201000000000"))).ok).toBe(false);
    expect((await verifyCode(good.replace(/^V2/, "V3"))).ok).toBe(false);
  });

  it("rejects an old three-part code and says why", async () => {
    device("web:test");
    const r = await verifyCode("201227525066.2027-12-05.ABCDEFGHJKLM");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("القديمة");
  });

  it("accepts nothing while no public key is set in the app", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    expect(Buffer.from(LICENSE_PUBLIC_KEY_B64, "base64").length).toBe(32);
    setPublicKeyForTests("");
    const r = await verifyCode(code);
    expect(r.ok).toBe(false);
    expect((await verifyCodeWith(code, TEST_PUB)).ok).toBe(true);
    // the real app key rejects a code made with the throwaway test key
    setPublicKeyForTests(null);
    expect((await verifyCode(code)).ok).toBe(false);
  });

  it("the generator has no default key", () => {
    expect(() => execFileSync("node", ["android-apk/tools/license-code.mjs", "201227525066", "2027-12-05", "ABCDE-12345"], { stdio: "ignore" })).toThrow();
  });
});
