import { generateKeyPairSync, webcrypto } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  activeLicense,
  clearLicense,
  savedLicense,
  deviceFingerprint,
  isPaid,
  licenseProblem,
  resetLicenseProblemForTests,
  saveLicense,
  setPublicKeyForTests,
  verifyStoredLicense,
} from "./license";
import { ACCEPTED_CERTS, signatureAccepted } from "./app-signature";

// jsdom's crypto has no subtle; the app runs where it does.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

/**
 * تقوية التفعيل: الكود بيتحقق منه تاني على الجهاز في كل فتح، والتخزين مش مصدر ثقة.
 * اللي بيتقفل هنا المدفوع بس، وكل حالة ليها سبب مكتوب بالعربي.
 */

const dir = mkdtempSync(join(tmpdir(), "lic-guard-"));
const keyFile = join(dir, "test-private.pem");
const pair = generateKeyPairSync("ed25519");
writeFileSync(keyFile, pair.privateKey.export({ format: "pem", type: "pkcs8" }));
const TEST_PUB = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

function generateCode(phone: string, expires: string, fp: string): string {
  return execFileSync("node", ["android-apk/tools/license-code.mjs", "--key", keyFile, phone, expires, fp], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function device(raw: string) {
  localStorage.setItem("device-fp", raw);
}

/** A phone that answers the two questions the guard asks: its own device id, and the APK signature. */
function installPhone(signature: string, ssaid = "phone-1") {
  const store = new Map<string, string>();
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    nativePromise: (plugin: string, method: string, options?: unknown) => {
      const arg = (options ?? {}) as { value?: string; key?: string };
      const key = arg.key ?? "license";
      if (plugin === "DeviceId" && method === "get") return Promise.resolve({ id: ssaid });
      if (plugin === "AppSignature" && method === "get") return Promise.resolve({ sha256: signature });
      if (plugin !== "LicenseStore") return Promise.resolve({});
      if (method === "get") return Promise.resolve({ value: store.get(key) ?? "" });
      if (method === "set") {
        store.set(key, arg.value ?? "");
        return Promise.resolve({});
      }
      if (method === "clear") {
        store.delete(key);
        return Promise.resolve({});
      }
      return Promise.resolve({});
    },
  };
  return store;
}

function removePhone() {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

const GOOD = ACCEPTED_CERTS[0]!;

describe("the licence on the device is checked again, not trusted as written", () => {
  beforeEach(() => {
    localStorage.clear();
    removePhone();
    clearLicense();
    resetLicenseProblemForTests();
    setPublicKeyForTests(TEST_PUB);
  });

  it("puts a hand-edited expiry back to the date the code carries", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    // What an edited copy looks like: a real code, a made-up expiry far in the future.
    saveLicense({ code, expires: "2099-01-01", phone: "201227525066", device: fp });
    expect(isPaid()).toBe(true);

    await verifyStoredLicense();
    expect(isPaid()).toBe(true);
    expect(activeLicense()?.expires).toBe("2027-12-05");
    expect(licenseProblem()).toBeNull();
  });

  it("locks the paid version when the code belongs to another phone", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    saveLicense({ code, expires: "2027-12-05", phone: "201227525066", device: fp });

    // A backup restored onto a second phone.
    device("web:other");
    expect(await verifyStoredLicense()).toBe(false);
    expect(isPaid()).toBe(false);
    expect(licenseProblem()).toBe("device");
  });

  it("locks the paid version when the stored code has already expired", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2020-01-01", fp);
    saveLicense({ code, expires: "2099-01-01", phone: "201227525066", device: fp });

    expect(await verifyStoredLicense()).toBe(false);
    expect(isPaid()).toBe(false);
    expect(licenseProblem()).toBe("expired");
  });

  it("locks the paid version when the phone's clock goes backwards", async () => {
    device("web:test");
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    saveLicense({ code, expires: "2027-12-05", phone: "201227525066", device: fp });
    // Last time the app ran: three days ahead of "now".
    localStorage.setItem("license-seen-at", String(Date.now() + 3 * 86_400_000));

    expect(await verifyStoredLicense()).toBe(false);
    expect(isPaid()).toBe(false);
    expect(licenseProblem()).toBe("clock");
  });

  it("locks the paid version on an APK signed with someone else's key", async () => {
    installPhone("AA:BB:CC");
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    saveLicense({ code, expires: "2027-12-05", phone: "201227525066", device: fp });

    expect(await verifyStoredLicense()).toBe(false);
    expect(isPaid()).toBe(false);
    expect(licenseProblem()).toBe("foreign-build");
    /**
     * **والترخيص بيفضل على الجهاز** (٢٥ ديسمبر ٢٠٢٦، قرار مينا): القفل مؤقت، والمسح مالوش رجعة —
     * ومفتاح الأكواد ضايع، فالعميل اللي دفع مش قادر ياخد كود بديل.
     */
    expect(savedLicense()).not.toBeNull();
  });

  it("keeps a genuine licence paid on our own build", async () => {
    installPhone(GOOD);
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    saveLicense({ code, expires: "2027-12-05", phone: "201227525066", device: fp });

    expect(await verifyStoredLicense()).toBe(true);
    expect(isPaid()).toBe(true);
    expect(licenseProblem()).toBeNull();
  });

  it("does not lock a paying phone that refused to give its device id", async () => {
    installPhone(GOOD);
    const fp = await deviceFingerprint();
    const code = generateCode("201227525066", "2027-12-05", fp);
    saveLicense({ code, expires: "2027-12-05", phone: "201227525066", device: fp });
    // The phone is now on another device id and the native read fails: the stored fingerprint is
    // not proof that the device changed, so nothing is locked on that doubt alone.
    localStorage.setItem("device-fp", "web:something-else");
    (window as unknown as { Capacitor?: { nativePromise: unknown } }).Capacitor!.nativePromise = (plugin: string, method: string, options?: unknown) => {
      if (plugin === "DeviceId") return Promise.reject(new Error("no id"));
      if (plugin === "AppSignature" && method === "get") return Promise.resolve({ sha256: GOOD });
      return Promise.resolve({ value: "" });
    };

    expect(await verifyStoredLicense()).toBe(true);
    expect(licenseProblem()).toBeNull();
  });
});

describe("an app signed with a foreign key is recognised", () => {
  it("accepts both of our certificates and nothing unknown", () => {
    expect(signatureAccepted(null)).toBe(true); // web, or an APK older than this check
    expect(signatureAccepted(ACCEPTED_CERTS[0]!)).toBe(true);
    expect(signatureAccepted(ACCEPTED_CERTS[1]!)).toBe(true);
    expect(signatureAccepted(ACCEPTED_CERTS[0]!.toLowerCase())).toBe(true);
    expect(signatureAccepted("AA:BB:CC")).toBe(false);
  });
});

/**
 * **«التفعيل يعيش مع التحديث»** (٢٥ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * الحالة اللي بتضيّع الترخيص: التفعيل بيحصل وبصمة الجهاز من الـWebView (`web:…`) لأن بلجن البصمة ما
 * ردّش، وبعد تحديث البلجن بيرد فالبصمة بقت `android:…`. التحقق كان بياخد البصمة الحالية ⇒ الكود
 * ما يتحققش أبدًا ⇒ العميل يفضل مقفول للأبد (ومفتاح الأكواد ضايع). القاعدة: التحقق بياخد البصمة
 * **المخزّنة مع الترخيص**، والبصمة الحالية بتتستخدم بس لكود جديد.
 */
describe("الترخيص بيعيش مع التحديث", () => {
  it("اتفعّل ببصمة web وبعدها البصمة بقت android — لسه مدفوع", async () => {
    installPhone(GOOD);
    const activationFp = "ABCDE-12345"; // بصمة وقت التفعيل (من الـWebView)
    const code = generateCode("201227525066", "2027-12-05", activationFp);
    saveLicense({ code, expires: "2027-12-05", phone: "201227525066", device: activationFp, device_source: "stored" });

    // بعد التحديث: بصمة أندرويد الحقيقية مختلفة تمامًا عن اللي الكود اتوقّع عليها.
    expect(await deviceFingerprint()).not.toBe(activationFp);

    expect(await verifyStoredLicense()).toBe(true);
    expect(isPaid()).toBe(true);
    expect(licenseProblem()).toBeNull();
    expect(savedLicense()?.device).toBe(activationFp);
  });
});
