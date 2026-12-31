import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const PENDING = readFileSync(resolve(process.cwd(), "src/components/app/PendingScreen.tsx"), "utf8");
const WARM = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
const ROUTE = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");

/**
 * ٣١ ديسمبر ٢٠٢٦: جسم القراءة انتقل من `invoicesQuery` (اللي بقى `queryFn: readInvoiceRowsForQuery`)
 * لدالة لوحدها. الحراس زي ما هم: جهاز فاضي ⇒ [] فورًا، والتنزيل في الخلفية قبل القراءة الطويلة.
 */
const queryFn = DATA.slice(DATA.indexOf("async function readInvoiceRowsForQuery"), DATA.indexOf("export interface HomeSummary"));
const background = DATA.slice(DATA.indexOf("export function downloadInvoicesInBackground"), DATA.indexOf("export const invoicesQuery"));

/**
 * أول فتح ما يستناش التنزيل.
 *
 * على جهاز فاضي (أو بعد مسح الكاش) الشاشة كانت بتقف على سبينر لحد ما قايمة الفواتير كلها تنزل —
 * ٣ دقايق على نت مينا. القاعدة: الشاشة بترسم فورًا، والقايمة بتنزل في الخلفية.
 */
describe("أول فتح: مفيش انتظار للتنزيل", () => {
  it("مفيش نسخة على الجهاز: القايمة بترجع فاضية فورًا والتنزيل يبدأ في الخلفية", () => {
    expect(queryFn).toContain('await readOfflineEntry<Invoice[]>("invoices", uid)');
    expect(queryFn).toContain("void downloadInvoicesInBackground(uid,");
    expect(queryFn).toContain("return [] as Invoice[];");
    // الفحص قبل القراءة الطويلة اللي من غير مهلة
    expect(queryFn.indexOf("void downloadInvoicesInBackground(uid,")).toBeLessThan(
      queryFn.indexOf('await withOfflineFallback(\n        "invoices"'),
    );
  });

  it("التنزيل بيتكتب على الجهاز وبيبلّغ الشاشات", () => {
    expect(background).toContain("fetchAllRowsResumable<Invoice>");
    expect(background).toContain('window.dispatchEvent(new Event("invoices-downloaded"))');
    expect(background).toContain('markListComplete("invoices", rows.length)');
    // محاولة واحدة في نفس الوقت
    expect(background).toContain("if (invoicesBackground) return invoicesBackground;");
  });

  it("الشاشات بتقرا القايمة أول ما تخلص", () => {
    expect(ROUTE).toContain('window.addEventListener("invoices-downloaded", onInvoices);');
  });

  it("خطوة التنزيل بتستنى التنزيل نفسه، فالشريط بيقول الحقيقة", () => {
    expect(WARM).toContain("await downloadInvoicesInBackground(userId);");
  });

  it("مفيش شاشة كاملة بتمنع الدخول", () => {
    /**
     * ٣٠ ديسمبر ٢٠٢٦: الشاشة بقت بترسم **إطار البرنامج** بدل الفراغ، ومفيش أي علامة انتظار عليها —
     * `aria-busy` اتشال مع السبينر. الحارس بقى: الإطار، ومن غير هيكل/سبينر/سطر/زرار.
     */
    expect(stripComments(PENDING)).not.toContain("size-9 animate-spin");
    expect(stripComments(PENDING)).not.toContain('className="grid min-h-[50vh]');
    expect(PENDING).toContain("<AppFrame />");
    expect(stripComments(PENDING)).not.toContain("animate-pulse");
    expect(stripComments(PENDING)).not.toContain("إعادة المحاولة");
  });
});
