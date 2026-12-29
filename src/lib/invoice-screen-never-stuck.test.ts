import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **الشاشة ما تقفش على «الفاتورة لسه بتتقرا»** (٢٨ ديسمبر ٢٠٢٦، مينا: «فاتورة مش فاتحه» — سكرين شوت
 * الساعة ٧:١٢ على ١.٩.٤١٦: سطر الانتظار لوحده، مفيش بنود ولا زرار).
 *
 * السبب المرجّح: من ١.٩.٤١٦ ميرور البنود بقى يتقري في الوضع المحلي (الختم المحلي)، وقراءته قراءة نص
 * ١٤ ميجا + `JSON.parse` على الخيط الرئيسي — فمؤقّت الـ٣ ثواني اللي بيطلّع «مش موجودة» ما بيشتغلش
 * أصلًا. الحارس هنا على المستويين: القراءة ليها سقف، والشاشة ليها زرار في كل حالة انتظار.
 */
const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");

describe("قراءة الميرور مالهاش سقف على الشاشة", () => {
  it("الميرور في مسار فتح الفاتورة بيتقري بسقف", () => {
    const at = DATA.indexOf("async function invoiceFromLinesMirror");
    const body = DATA.slice(at, at + 900);
    expect(body).toContain("withDeadline(readLinesMirror(), 2_500)");
  });

  it("ورسالة «مش متحمّلة» كمان مالهاش سقف مفتوح", () => {
    expect(DATA).toContain("withDeadline(readLinesMirror(), 800)");
  });
});

describe("كل حالة انتظار في شاشة الفاتورة ليها مخرج", () => {
  it("حالة الانتظار الأولى بلا سطر انتظار وبلا زرار", () => {
    // **قرار مينا ٢٩ ديسمبر ٢٠٢٦**: «مش عاوز الرسالة دي» — شاشة الفاتورة ما تعرضش حالة وسطية خالص.
    const at = SCREEN.indexOf("if (invoiceRead.isPending && !readTimedOut && !gaveUp) {");
    expect(at).toBeGreaterThan(-1);
    const body = SCREEN.slice(at, SCREEN.indexOf("if (!invoice) {", at));
    expect(body).not.toContain("الفاتورة لسه بتتقرا");
    expect(body).not.toContain('t("جرّب تقراها تاني")');
  });

  it("حالة «محاولات تلقائية» بلا سطر انتظار كمان", () => {
    const at = SCREEN.indexOf("if (autoTries < 3 && !gaveUp) {");
    expect(at).toBeGreaterThan(-1);
    const body = SCREEN.slice(at, SCREEN.indexOf("return (", at + 10) + 1200);
    expect(body).not.toContain("الفاتورة لسه بتتقرا");
    expect(body).not.toContain('t("جرّب تقراها تاني")');
  });

  it("الانتظار ما بقاش مقصور على السيرفر — الوضع المحلي كمان", () => {
    expect(SCREEN).not.toContain("if (!isLocal && invoiceRead.isPending");
  });
});

describe("ترتيب مصادر القراءة: الرخيص الأول", () => {
  it("المفتاح أولًا، وبعده القايمة/الطابور، والميرور آخر واحد", () => {
    const at = DATA.indexOf("export const invoiceQuery");
    const body = DATA.slice(at, at + 3000);
    const key = body.indexOf("deviceInvoice(id, { mirror: false })");
    const list = body.indexOf("invoiceFromCachedList(id)");
    const mirror = body.indexOf("deviceInvoice(id, { mirror: true })");
    expect(key).toBeGreaterThan(-1);
    expect(list).toBeGreaterThan(key);
    expect(mirror).toBeGreaterThan(list);
  });

  it("فاتورة اتحفظت للتوّ ما بتدفعش تمن قراءة الميرور", () => {
    // `deviceInvoice` بترجّع من المفتاح قبل ما تلمس الميرور
    const at = DATA.indexOf("async function deviceInvoice");
    // نافذة أوسع: تعليقات `deviceInvoice` بقت أطول من ١٢٠٠ حرف، فالبحث كان بيرجّع -1.
    const body = DATA.slice(at, at + 3000);
    expect(body.indexOf("readOfflineEntry<Invoice>(`invoice:${id}`")).toBeLessThan(body.indexOf("invoiceFromLinesMirror(id)"));
    expect(body).toContain("opts.mirror === false ? undefined : await invoiceFromLinesMirror(id)");
  });
});

/**
 * **الوضع المحلي: صفر شبكة في فتح الفاتورة** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: ٢٠٫٥ ثانية على
 * a18702dd و٢٥-٢٩ على 2c6154d8، والبروفايل محلي ومفيهوش ميرور — يعني الوقت كله انتظار شبكة).
 */
describe("الوضع المحلي بيتعرف من الجهاز", () => {
  it("قبل أي طلب سيرفر", () => {
    const at = DATA.indexOf("export const invoiceQuery");
    const body = DATA.slice(at, at + 4000);
    const guard = body.indexOf("if (isLocalOnly() || isLocalCompany())");
    const net = body.indexOf("liveInvoice(id)");
    expect(guard).toBeGreaterThan(-1);
    expect(net).toBeGreaterThan(guard);
  });

  it("والمصدر مخزّن على الجهاز، مش حالة موديول", () => {
    expect(DATA).toContain('String(cacheScope(uid) ?? "").startsWith("local-company-")');
  });
});
