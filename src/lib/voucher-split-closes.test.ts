import { describe, expect, it } from "vitest";
import { voucherHtml } from "./share";
import type { AppSettings, Payment } from "./types";

/**
 * **السند المقسم لازم يقفل حسابيًا** (٣٠ ديسمبر ٢٠٢٦).
 *
 * سند واحد مدفوع بطريقتين = صفوف كتير بنفس `group_id`. الورق بيطبع «المبلغ المحصّل» = مجموع
 * الأجزاء، لكن «الحساب قبل» كان بيتحسب من أثر **الجزء الأول بس** (`payment.amount`)، فالسطور
 * الثلاثة ما كانتش تقفل: قبل ١٬٧٠٠ + ٨٠٠ ≠ بعد ١٬٢٠٠. الكشف بيعرض السند كله صف واحد برصيد
 * ما بعد كل السند، فالورق لازم يقرا نفس الرقم.
 */
const settings = {
  user_id: "u1",
  store_name: "شركة النور",
  phone: "01000000000",
  address: "شارع الجمهورية",
  currency: "ج.م",
  whatsapp_country_code: "20",
  pricing_mode: "global",
  app_pin_hash: null,
  invoice_footer: null,
  logo_path: null,
  rep_name: null,
  rep_phone: null,
  language: "ar",
  currency_code: null,
  lock_timeout_minutes: -1,
  pin_for_delete: false,
} as AppSettings;

const part = (id: string, amount: number, method: string, reference: string | null = null) =>
  ({ id, party_type: "customer", party_id: "c1", party_name: "عميل", amount, notes: null, method, reference, created_at: "2026-12-20T10:00:00", direction: "in", group_id: "g1" }) as Payment;

describe("سند مقسم على أكتر من طريقة", () => {
  it("الحساب قبل + المبلغ المحصّل = الحساب بعد (مجموع الأجزاء)", () => {
    const parts = [part("p1", 500, "نقدي"), part("p2", 300, "إنستا باي", "TR-9")];
    // الحساب كان ٢٠٠٠، السند ٨٠٠، فبقى ١٢٠٠.
    const html = voucherHtml(settings, parts[0]!, "عميل", 1200, [
      { method: "نقدي", amount: 500, reference: null },
      { method: "إنستا باي", amount: 300, reference: "TR-9" },
    ]);
    expect(html).toContain("2,000"); // الحساب قبل التحصيل
    expect(html).toContain("800"); // المبلغ المحصّل = مجموع الأجزاء
    expect(html).toContain("1,200"); // الحساب بعد التحصيل
    expect(html).not.toContain("1,700"); // قبل محسوب على الجزء الأول بس
  });

  it("سند صرف مقسم (مرتجع) بيقفل بنفس القاعدة والإشارة الصح", () => {
    // مرتجع كاش لعميل: صرف ٤٠٠ على جزئين، والحساب زاد من ٧٠٠ لـ ١٬١٠٠ (فلوس رجعت له).
    const parts = [
      { ...part("p1", 250, "نقدي"), party_type: "customer", direction: "out" } as Payment,
      { ...part("p2", 150, "محفظة إلكترونية"), party_type: "customer", direction: "out" } as Payment,
    ];
    const html = voucherHtml(settings, parts[0]!, "عميل", 1100, [
      { method: "نقدي", amount: 250, reference: null },
      { method: "محفظة إلكترونية", amount: 150, reference: null },
    ]);
    expect(html).toContain("700");
    expect(html).toContain("400");
    expect(html).toContain("1,100");
    expect(html).not.toContain("850"); // قبل محسوب على الجزء الأول بس
  });
});
