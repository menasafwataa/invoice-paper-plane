// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

/**
 * حارس: **معرّف الجلسة المحلية ما بيتغيّرش** (٢٥ ديسمبر ٢٠٢٦).
 *
 * القياس اللي اتعمل على vc342: فاتورتين اتكتبوا تحت `local-my3aa40y-…`، وبعد شوية الجلسة بقت
 * `local-my3b21fr-…` — شركة تانية على نفس الجهاز. النتيجة: التقارير صفر، القايمة فاضية، الرئيسية
 * صفر، وكل مستند مكتوب قبل التغيير بقى غير مرئي. الحارس ده بيثبّت إن النداء التاني (وأي نداء بعد
 * ما الجلسة تتقرا) بيرجّع نفس المعرّف.
 */
const { startLocalSession } = await import("./anon-entry");

describe("معرّف الجهاز المحلي ثابت", () => {
  beforeEach(() => localStorage.clear());

  it("نداءين ورا بعض = نفس المعرّف", () => {
    const a = startLocalSession(1000).userId;
    const b = startLocalSession(2000).userId;
    expect(b).toBe(a);
  });

  it("لو الجلسة اتمسحت، المعرّف لسه موجود في مفتاح الجهاز", () => {
    const a = startLocalSession(1000).userId;
    localStorage.removeItem("sb-local-auth-token");
    const b = startLocalSession(3000).userId;
    expect(b).toBe(a);
    expect(localStorage.getItem("local-device-id:v1")).toBe(a);
  });
});
