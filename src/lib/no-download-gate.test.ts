import { describe, expect, it, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setLocalOnly } from "./local-only";

/**
 * حارس «مفيش بوابة تنزيل ومفيش سحب فواتير في الشركة ذات المستخدم الواحد» (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا على vc176: البرنامج بيعمل مزامنة كاملة لـ١٠٬٧٣٢ فاتورة وهو شغال، وكل شاشة بتقف على
 * «البيانات لسه بتنزّل». القرار: (١) مفيش سحب فواتير في الوضع المحلي، (٢) مفيش شاشة انتظار
 * بين التنقلات، (٣) مفيش بانر أحمر للحركات المرفوضة.
 *
 * الحارس ده بيمنع أي واحد فيهم يرجع.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("مفيش سحب فواتير في الشركة ذات المستخدم الواحد", () => {
  it("invoicesQuery بيرجّع نسخة الجهاز على طول في الوضع المحلي", () => {
    const src = read("src/lib/data.ts");
    const at = src.indexOf("export const invoicesQuery");
    const body = src.slice(at, at + 4000);
    expect(body).toContain("if (uid && isLocalOnly())");
    // وقبل أي قراءة على السيرفر: أول شرط بعد الـuid.
    expect(body.indexOf("if (uid && isLocalOnly())")).toBeLessThan(body.indexOf("if (uid && isOnline())"));
  });

  it("تنزيل الفواتير في الخلفية بيقف في الوضع المحلي", () => {
    const src = read("src/lib/data.ts");
    const at = src.indexOf("export function downloadInvoicesInBackground");
    const body = src.slice(at, at + 900);
    expect(body).toContain("if (isLocalOnly()) return Promise.resolve(true);");
  });

  it("خطوات التنزيل اللي بتسحب فواتير أو بنودها محمية كلها", () => {
    const src = read("src/lib/warmup.ts");
    // كل خطوة من الأربعة (أول صفحة، أحدث الفواتير، كل الفواتير، البنود) ليها شرط محلي.
    expect(src).toContain('key: "invoices_page"');
    expect(src).toContain('key: "invoices_recent"');
    expect(src).toContain('key: "invoices"');
    expect(src).toContain('key: "invoice_items"');
    const guards = src.split("if (isLocalOnly())").length - 1;
    expect(guards).toBeGreaterThanOrEqual(4);
  });

  it("وقت التشغيل: الوضع المحلي ما بينداش أي طلب شبكة", async () => {
    setLocalOnly(true);
    const fetchSpy = vi.spyOn(globalThis, "fetch" as never).mockImplementation((() =>
      Promise.reject(new Error("no network in local-only"))) as never);
    const { downloadInvoicesInBackground } = await import("./data");
    await expect(downloadInvoicesInBackground("user-1")).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    setLocalOnly(false);
  });
});

describe("مفيش شاشة «البيانات لسه بتنزّل»", () => {
  it("الراوتر ما بيعيّنش شاشة انتظار", () => {
    const src = read("src/router.tsx");
    expect(src).not.toContain("ScreenDownloading");
    expect(src).not.toContain("defaultPendingComponent");
  });

  it("الرئيسية بتترسم من المحلي، مش من بوابة", () => {
    const src = read("src/routes/_authenticated/index.tsx");
    expect(src).not.toContain("HomeDownloading");
    expect(src).not.toContain("ScreenDownloading");
    expect(src).toContain("?? EMPTY_SETTINGS");
  });

  it("شاشة الفاتورة ما بتقفش على شاشة تنزيل", () => {
    expect(read("src/routes/_authenticated/invoice.$id.tsx")).not.toContain("ScreenDownloading");
  });

  it("البانر الأحمر مش في الشاشات", () => {
    expect(read("src/routes/_authenticated/invoices.tsx")).not.toContain("<RefusedWritesBanner />");
  });
});
