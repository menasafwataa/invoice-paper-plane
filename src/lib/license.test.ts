import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLicense,
  daysLeft,
  deviceFingerprint,
  featureUnlocked,
  generateCode,
  isPaid,
  saveLicense,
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
