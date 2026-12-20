import { describe, expect, it } from "vitest";
import { pingOutcomeFor } from "./install-ping";

/**
 * الرفض (403 / 42501) مش خطأ شبكة: ما يتعادش. كان البرنامج بيبعت ٥ طلبات مرفوضة في كل فتح
 * (محاولة + ٤ إعادات) والعدّاد فاضي لأن `company_id` مكانش بيتبعت (٢٠ ديسمبر ٢٠٢٦).
 */
describe("install_pings — نتيجة المحاولة", () => {
  it("رفض صلاحيات: بلاش إعادة", () => {
    expect(pingOutcomeFor({ status: 403 })).toBe("stop");
    expect(pingOutcomeFor({ code: "42501" })).toBe("stop");
    expect(pingOutcomeFor({ message: 'new row violates row-level security policy' })).toBe("stop");
    expect(pingOutcomeFor({ message: "JWT expired" })).toBe("stop");
  });

  it("خطأ شبكة: جرّب تاني", () => {
    expect(pingOutcomeFor({ message: "Failed to fetch" })).toBe("retry");
    expect(pingOutcomeFor(new Error("timeout"))).toBe("retry");
  });

  it("مفيش خطأ: اتكتبت", () => {
    expect(pingOutcomeFor(null)).toBe("sent");
    expect(pingOutcomeFor(undefined)).toBe("sent");
  });
});
