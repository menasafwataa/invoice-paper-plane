// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

/**
 * **تفعيل مثبّت لجهاز مينا** (٢٥ ديسمبر ٢٠٢٦، قرار المنسّق).
 *
 * مفتاح الأكواد ضاع، والسر القديم مرفوض يرجع (كان مكشوف في تاريخ git). الحل: قايمة ثابتة جوه الكود
 * فيها بصمة الجهاز والرقم وتاريخ الانتهاء، بتتقرا مع الترخيص المحفوظ — فالجهاز بيفتح مدفوع من أول
 * تشغيل بدون أي كود، وما فيش أي باب لتوليد تفعيل من بره.
 */
const { hydrateLicense, isPaid, activeLicense, clearLicense, setDeviceFingerprintForTests } = await import("./license");

beforeEach(() => {
  localStorage.clear();
  clearLicense();
  setDeviceFingerprintForTests(null);
});

describe("قايمة تفعيل الأجهزة", () => {
  it("البصمة المثبّتة (WN5M7-PZR5A) ⇒ مدفوع من غير أي كود، لحد ٢٠٢٧-١٢-٠٥", async () => {
    setDeviceFingerprintForTests("WN5M7-PZR5A");
    await hydrateLicense();
    expect(activeLicense()?.expires).toBe("2027-12-05");
    expect(activeLicense()?.phone).toBe("201227525066");
    expect(isPaid()).toBe(true);
  });

  it("نفس البصمة ببادئة المنصة (android: / web:) ⇒ مدفوع برضه", async () => {
    for (const fp of ["android:WN5M7-PZR5A", "web:WN5M7-PZR5A", "wn5m7pzr5a", "WN5M7 PZR5A"]) {
      setDeviceFingerprintForTests(fp);
      await hydrateLicense();
      expect(activeLicense()?.expires).toBe("2027-12-05");
      expect(isPaid()).toBe(true);
    }
  });

  it("بصمة تانية ⇒ مجاني", async () => {
    setDeviceFingerprintForTests("ZZZZZ-99999");
    await hydrateLicense();
    expect(activeLicense()).toBeNull();
    expect(isPaid()).toBe(false);
  });
});
