import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * الشاشة بترسم أول صفوف من النسخة المحفوظة فورًا، مش بعد ما تتحمّل كل حاجة.
 *
 * مينا: «البرنامج تقيل وهو شغال بيه». القياس (offline، بيانات كاملة، من /tmp/e2e):
 *   العملاء 2945ms، الفواتير 2179ms، الرئيسية 1697ms.
 * السببين:
 *  ١) كل قايمة كانت بتتقرا من النسخة كلها: فتح «العملاء» كان بيفك ضغط تاريخ الفواتير والبنود
 *     وكل قايمة تانية على الموبايل (5.7 ميجا) عشان ٢٠٤ صف (offline-cache.ts readCopy).
 *  ٢) العملاء كانت بترسم كل الأطراف (٢٠٤) في أول رسم، والفواتير كانت بتبدأ قراءة التاريخ الكامل
 *     قبل أول رسم.
 * بعد التصليح: العملاء 1576ms، الفواتير 1661ms، الرئيسية 1440ms.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("أول رسم من النسخة المحفوظة", () => {
  it("القايمة بتتقرا لوحدها، مش من النسخة كلها", () => {
    const src = read("src/lib/offline-cache.ts");
    const copy = src.slice(src.indexOf("async function readCopy<T>"));
    const body = copy.slice(0, copy.indexOf("\n}"));
    // السجل بالاسم الأول، ومن غير ما تتقرا النسخة كلها قبلها.
    expect(body).toMatch(/readEntryNamed<T>\(/);
    expect(body.indexOf("readEntryNamed")).toBeLessThan(body.indexOf("read(") === -1 ? Infinity : body.indexOf("read("));
    // وقراءة قايمة واحدة بالاسم كمان بقت من سجلها.
    const entry = src.slice(src.indexOf("export async function readOfflineEntry"));
    expect(entry.slice(0, entry.indexOf("\n}"))).toMatch(/readEntryNamed/);
  });

  it("العملاء بترسم ٥٠ صف والباقي مع التمرير", () => {
    const src = read("src/routes/_authenticated/parties.tsx");
    expect(src).toMatch(/useState\(50\)/);
    expect(src).toMatch(/list\.slice\(0, shownRows\)\.map\(/);
    expect(src).toMatch(/IntersectionObserver/);
    // مفيش رسم للقايمة كلها
    expect(src).not.toMatch(/\{list\.map\(\(p\) => \{/);
  });

  it("الفواتير بترسم الصفحة الأولى، والتاريخ الكامل بيبدأ بعد أول رسم", () => {
    const src = read("src/routes/_authenticated/invoices.tsx");
    expect(src).toMatch(/useQuery\(\{ \.\.\.invoicesQuery\(\), enabled: fullReady \}\)/);
    expect(src).toMatch(/setTimeout\(\(\) => setFullReady\(true\), 0\)/);
  });
});
