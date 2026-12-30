import { describe, expect, it, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { installLocalOnlyNetworkGuard, setLocalOnly } from "./local-only";
import { stripComments } from "@/test/strip-comments";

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
  it("قراءة الفواتير بترجّع نسخة الجهاز على طول في الوضع المحلي", () => {
    /**
     * **القراءة اتفصلت في دالة واحدة** (٣٠ ديسمبر ٢٠٢٦): `invoicesQuery` و`invoicesCountQuery` بقوا
     * بينادوا `readInvoiceRowsForQuery` — مصدر واحد للصفوف. الشرط نفسه ما اتغيّرش، مكانه بقى في
     * الدالة المشتركة، والتست بيتأكد منه هناك بدل ما يتعلّق بشكل الاستيراد.
     */
    const src = read("src/lib/data.ts");
    const at = src.indexOf("async function readInvoiceRowsForQuery");
    expect(at).toBeGreaterThan(-1);
    const body = src.slice(at, at + 5000);
    expect(body).toContain("if (uid && isLocalOnly())");
    // وقبل أي قراءة على السيرفر: أول شرط بعد الـuid.
    expect(body.indexOf("if (uid && isLocalOnly())")).toBeLessThan(body.indexOf("if (uid && isOnline())"));
    // والكويريان الاتنين بياخدوا من نفس الدالة.
    expect(src).toContain("queryFn: readInvoiceRowsForQuery,");
    expect(src).toContain("(await readInvoiceRowsForQuery()).length");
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

  it("وقت التشغيل: الوضع المحلي ما بينداش أي طلب شبكة — على مستوى التطبيق", async () => {
    /**
     * الحارس على `fetch` نفسه، فالاختبار بيعدّ النداءات تحته: أي مسار — فواتير، عملاء، إعدادات،
     * فريق — لازم يعدّي بصفر نداءات في الوضع المحلي.
     */
    let calls = 0;
    const realFetch = globalThis.fetch;
    (globalThis as unknown as { fetch: unknown }).fetch = () => {
      calls += 1;
      return Promise.reject(new Error("blocked in test"));
    };
    installLocalOnlyNetworkGuard();
    setLocalOnly(true);
    const { settingsQuery, partiesQuery, invoicesQuery, teamQuery } = await import("./data");
    // كل نداء بسقف قصير: اللي بيستنى شبكة (مش موجودة هنا) ما يعلّقش التست، والمهم إنه ما وصلش.
    const within = (p: unknown) =>
      Promise.race([Promise.resolve(p).catch(() => undefined), new Promise((r) => setTimeout(r, 600))]);
    for (const run of [
      () => settingsQuery().queryFn?.({} as never),
      () => partiesQuery("customers").queryFn?.({} as never),
      () => invoicesQuery().queryFn?.({} as never),
      () => teamQuery().queryFn?.({} as never),
    ]) {
      await within(run());
    }
    expect(calls).toBe(0);
    // والحارس مش مقفول على الكل: بره الوضع المحلي النداء بيعدّي.
    setLocalOnly(false);
    await fetch("https://example.test").catch(() => undefined);
    expect(calls).toBe(1);
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
    setLocalOnly(false);
  }, 20_000);
});

describe("مفيش شاشة «البيانات لسه بتنزّل»", () => {
  it("الراوتر ما بيعيّنش شاشة انتظار", () => {
    const src = read("src/router.tsx");
    expect(stripComments(src)).not.toContain("ScreenDownloading");
    expect(stripComments(src)).not.toContain("defaultPendingComponent");
  });

  it("الرئيسية بتترسم من المحلي، مش من بوابة", () => {
    const src = read("src/routes/_authenticated/index.tsx");
    expect(stripComments(src)).not.toContain("HomeDownloading");
    expect(stripComments(src)).not.toContain("ScreenDownloading");
    expect(src).toContain("?? EMPTY_SETTINGS");
  });

  it("شاشة الفاتورة ما بتقفش على شاشة تنزيل", () => {
    expect(read("src/routes/_authenticated/invoice.$id.tsx")).not.toContain("ScreenDownloading");
  });

  it("البانر الأحمر مش في الشاشات", () => {
    expect(read("src/routes/_authenticated/invoices.tsx")).not.toContain("<RefusedWritesBanner />");
  });
});
