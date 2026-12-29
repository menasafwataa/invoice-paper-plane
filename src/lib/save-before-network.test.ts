import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **الحفظ يكتب على الجهاز الأول، والنت بعده** (٢٩ ديسمبر ٢٠٢٦، ٤٤٥ — قاعدة مينا المطلقة).
 *
 * بوابة النسخ شافت «حفظ» بيحاول يكلم السيرفر ورجع 530 والفاتورة ما اتكتبتش. القاعدة: المستند
 * بيتكتب على الجهاز **قبل** أي نداء شبكة؛ المزامنة بعد الكتابة، وفشلها ما يضيّعش المستند ولا
 * يعرض رسالة خطأ بدل «اتحفظ».
 *
 * الاختبار ده بيقفل الترتيب في الكود نفسه: `enqueueInvoice` (الكتابة على الجهاز) قبل نداء السيرفر
 * (`saveInvoiceOnce`)، ومسار فشل الشبكة (`keepFailedSave`) بيركن الفاتورة على الجهاز.
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("الحفظ على الجهاز قبل الشبكة", () => {
  it("الكتابة على الجهاز (enqueueInvoice) قبل نداء السيرفر (saveInvoiceOnce)", () => {
    const device = src.indexOf("const parked = enqueueInvoice(");
    const network = src.indexOf("saveInvoiceOnce(payload, savedItems, saveKey.current");
    expect(device).toBeGreaterThan(0);
    expect(network).toBeGreaterThan(0);
    expect(device).toBeLessThan(network);
  });

  it("النص بيقولها صريح: الفاتورة على الجهاز قبل ما الطلب يمشي", () => {
    expect(src).toContain("A new invoice is on the device BEFORE the request leaves");
  });

  it("فشل الشبكة بيركن الفاتورة على الجهاز بدل ما يضيعها", () => {
    expect(src).toContain("const keepFailedSave = async (e: unknown)");
    expect(src).toContain("enqueueInvoice(uid, a.payload, a.items");
    // وبيتنادى على أي فشل شبكة، مش على كل خطأ
    expect(src).toContain("if (!isNetworkFailure(e)) return false;");
  });

  it("المسار الأوفلاين بيثبت المستند في القوايم ويقول «محفوظة على الجهاز»", () => {
    expect(src).toContain("applyStockForQueuedSave(parked.localId, parked.invoice);");
    expect(src).toContain('t("مفيش نت — الفاتورة محفوظة على الجهاز وهتتبعت لوحدها أول ما النت يرجع")');
  });

  it("مفيش أي تنقّل للقايمة بعد الحفظ — المستند يفضل مفتوح", () => {
    /**
     * ٤٤٦: بوابة النسخ على المنشور شافت الصفحة رايحة `/invoices` بعد الحفظ. التنقّل كان في **أربع**
     * مسارات (الحفظ العادي · الأوفلاين · الطابور · فشل الشبكة). الشرط: صفر `navigate({ to: "/invoices" })`
     * بعد حفظ، و«تم الحفظ» بيتقال في كل مسار.
     */
    expect(src).not.toContain('navigate({ to: "/invoices" })');
    expect((src.match(/setJustSaved\(true\)/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it("الكتابة على الجهاز بتتحقق، والفشل بيوصل للشاشة", () => {
    expect(src).toContain('toast.error(t("الفاتورة ما اتحفظتش على الجهاز — جرّب تحفظ تاني."))');
  });
});
