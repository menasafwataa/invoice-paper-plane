import { execFileSync } from "node:child_process";
import { generateKeyPairSync, webcrypto } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLicense,
  deviceFingerprint,
  hydrateLicense,
  isPaid,
  licenseProblem,
  resetLicenseProblemForTests,
  saveLicense,
  setPublicKeyForTests,
  verifyCode,
} from "./license";

// jsdom's crypto has no subtle; the app runs in a real browser and in the Android WebView, where it does.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

const dir = mkdtempSync(join(tmpdir(), "lic-update-"));
const keyFile = join(dir, "test-private.pem");
const pair = generateKeyPairSync("ed25519");
writeFileSync(keyFile, pair.privateKey.export({ format: "pem", type: "pkcs8" }));
const TEST_PUB = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

function generateCode(phone: string, expires: string, fp: string): string {
  return execFileSync("node", ["android-apk/tools/license-code.mjs", "--key", keyFile, phone, expires, fp], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/**
 * جهاز: بصمة أندرويد (`native`) + مخزن الترخيص الدائم. `ssaid` بيتغيّر لما البلجن يبدأ يرد بعد
 * تحديث (الحالة اللي ضيّعت الترخيص: التفعيل اتعمل ببصمة `web:…` والنهارده البصمة `android:…`).
 */
function installPhone(ssaid: string) {
  const store = new Map<string, string>();
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    nativePromise: (plugin: string, method: string, options?: unknown) => {
      const arg = (options ?? {}) as { value?: string; key?: string };
      const key = arg.key ?? "license";
      if (plugin === "DeviceId" && method === "get") return Promise.resolve({ id: ssaid });
      if (plugin === "AppSignature" && method === "get") return Promise.resolve({ sha256: "" });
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

describe("التفعيل يعيش مع التحديث — مسار الاسترجاع", () => {
  beforeEach(() => {
    localStorage.clear();
    clearLicense();
    resetLicenseProblemForTests();
    setPublicKeyForTests(TEST_PUB);
  });

  /**
   * **العيب اللي الاختبار ده بيقفله** (٢٧ ديسمبر ٢٠٢٦): بعد تحديث ضيّع تخزين الـWebView، الترخيص
   * موجود في المخزن الدائم بس. الاسترجاع كان بيتحقق ببصمة الجهاز **الحالية** — والترخيص اللي اتعمل
   * ببصمة `web:…` (بلجن البصمة ما ردّش وقت التفعيل) ما بيتحققش بعد ما البلجن بقى يرد، فالدالة
   * ترجع في صمت والبرنامج يفتح **مجاني** (وده بلاغ «التحديث رجّع النسخة المدفوعة لعادية»).
   * القاعدة: التحقق بالبصمة اللي الكود اتوقّع عليها، زي `verifyStoredLicense` بالحرف.
   */
  it("الترخيص اللي اتعمل ببصمة الـWebView بيرجع مدفوع بعد ما تخزين الـWebView يضيع والبصمة تبقى android", async () => {
    const store = installPhone("phone-after-update");
    const activationFp = "ABCDE-12345"; // البصمة وقت التفعيل، من الـWebView
    const code = generateCode("201000000000", "2027-12-05", activationFp);

    // الترخيص في المخزن الدائم بس — تخزين الـWebView ضاع مع التحديث.
    store.set(
      "license",
      JSON.stringify({ code, expires: "2027-12-05", phone: "201000000000", device: activationFp, device_source: "stored" }),
    );
    expect(localStorage.getItem("license")).toBeNull();
    expect(isPaid()).toBe(false);

    await hydrateLicense();

    expect(isPaid()).toBe(true);
    expect(licenseProblem()).toBeNull();
    // والبصمة المخزّنة تفضل هي هي، والمصدر يفضل `stored` فالتحقق بعد كده يمشي بنفس القاعدة.
    expect(JSON.parse(localStorage.getItem("license") ?? "{}")).toMatchObject({
      device: activationFp,
      device_source: "stored",
    });
  });

  it("الترخيص اللي اتعمل على بصمة أندرويد لجهاز تاني ما بيرجعش مدفوع", async () => {
    const store = installPhone("another-phone");
    const otherPhoneFp = "ZZZZZ-99999";
    const code = generateCode("201000000000", "2027-12-05", otherPhoneFp);
    store.set(
      "license",
      JSON.stringify({ code, expires: "2027-12-05", phone: "201000000000", device: otherPhoneFp, device_source: "native" }),
    );

    await hydrateLicense();

    expect(isPaid()).toBe(false);
    // والسبب يتقال على الكارت بدل «النسخة المجانية» بلا تفسير.
    expect(licenseProblem()).toBe("device");
  });

  it("الترخيص المنتهي ما بيرجعش مدفوع، والسبب مقروء", async () => {
    const store = installPhone("phone-1");
    const fp = await deviceFingerprint();
    const code = generateCode("201000000000", "2020-01-01", fp);
    store.set(
      "license",
      JSON.stringify({ code, expires: "2020-01-01", phone: "201000000000", device: fp, device_source: "native" }),
    );

    await hydrateLicense();

    expect(isPaid()).toBe(false);
    expect(licenseProblem()).toBe("expired");
  });

  it("ترخيص سليم على نفس الجهاز بيرجع مدفوع", async () => {
    const store = installPhone("phone-1");
    const fp = await deviceFingerprint();
    const code = generateCode("201000000000", "2027-12-05", fp);
    const checked = await verifyCode(code);
    if (!checked.ok) throw new Error(checked.reason);
    saveLicense({ ...checked.license, device_source: "native" });
    localStorage.clear(); // التحديث ضيّع تخزين الـWebView
    store.set("license", JSON.stringify({ ...checked.license, device_source: "native" }));

    await hydrateLicense();

    expect(isPaid()).toBe(true);
    expect(licenseProblem()).toBeNull();
  });
});
