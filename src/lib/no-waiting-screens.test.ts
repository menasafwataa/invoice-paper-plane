import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * **صفر شاشات انتظار في البرنامج** (٢٩ ديسمبر ٢٠٢٦، مينا).
 *
 * سكرين شوتين: «لسه بنجهّز الشاشة… إعادة المحاولة · افتح الرئيسية» على هيكل تحميل، و«الفاتورة لسه
 * بتتقرا من الجهاز…». والاتنين بيفضلوا واقفين بعد الرجوع للبرنامج. القاعدة اللي طلبها: مفيش هيكل،
 * مفيش «لسه»، مفيش سبينر بيغطي شاشة، مفيش زرار إعادة محاولة على حالة انتظار. الشاشة بتفتح باللي
 * على الجهاز، ولو مفيش داتا بتفتح فاضية بحالتها الطبيعية، والتحميل بيكمّل في الخلفية.
 */
const read = (p: string) => stripComments(readFileSync(resolve(process.cwd(), p), "utf8"));

describe("صفر شاشات انتظار", () => {
  it("شاشة انتظار الراوتر ما بترسمش ولا حاجة", () => {
    const pending = read("src/components/app/PendingScreen.tsx");
    expect(pending).toContain("return null;");
    expect(pending).not.toContain("animate-pulse");
    expect(pending).not.toContain("aria-busy");
    expect(pending).not.toContain("إعادة المحاولة");
  });

  it("مفيش هيكل تحميل في «بنود من غير تكلفة»", () => {
    const src = read("src/routes/_authenticated/uncosted.tsx");
    expect(src).not.toContain("animate-pulse");
    expect(src).not.toContain('{t("إعادة المحاولة")}');
  });

  it("مفيش هيكل تحميل في شاشة عدد الأجهزة", () => {
    const src = read("src/routes/_authenticated/install-stats.tsx");
    expect(src).not.toContain("animate-pulse");
  });

  it("القايمة اللي لسه بتنزّل ما بتقولش ولا بترسم حاجة", () => {
    const src = read("src/components/app/ListDownloading.tsx");
    expect(src).toContain("return null;");
    expect(src).not.toContain("لسه بتنزّل");
  });

  it("الرجوع من الخلفية ما بيعملش تهيئة ولا قراءة", () => {
    // كل هاندلر `visibilitychange` في الليّاوت بيرجع من غير نداء: الرجوع بيعيد الرسم من الذاكرة.
    const src = read("src/routes/_authenticated/route.tsx");
    expect(src).toContain('if (document.visibilityState === "visible") return;');
    expect(src).not.toContain("rehydrateOnVisible");
  });
});
