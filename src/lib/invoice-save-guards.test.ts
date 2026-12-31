import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **تلات حاجات في شاشة الفاتورة** (٢٨ ديسمبر ٢٠٢٦، مينا):
 *  ١) «عدلت السعر في الفاتورة طلعت بنفس السعر الموجود في كارت الصنف».
 *  ٢) الشاشة بتقع بعد الحفظ («تعذر تحميل الصفحة»).
 *  ٣) الشاشة بتقع أول ما يدوس «تعديل».
 *
 * التستات دي حارسة على النص: كل واحدة بتقيس الشرط اللي بيمنع العيب، لأن الشاشة نفسها مكوّن ٤ آلاف
 * سطر ومعاه محرّر وقاعدة — البوابة هي اللي بتقيس السلوك على جهاز حقيقي.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

const slice = (from: string, to: string) => {
  const at = SRC.indexOf(from);
  expect(at, `${from} مش موجود`).toBeGreaterThan(-1);
  const end = SRC.indexOf(to, at);
  expect(end, `${to} مش موجود بعد ${from}`).toBeGreaterThan(at);
  return SRC.slice(at, end);
};

describe("السعر اللي بيتكتب بالإيد ما بيرجعش لسعر الكارت", () => {
  const setPrice = slice("const setPrice = (idx: number, price: number)", "const itemWriteTimers");

  it("الكتابة اليدوية بتسجّل السطر في chosenLines", () => {
    expect(setPrice).toContain("chosenLines.current.add(lineKey(line))");
  });

  it("والتسجيل بيحصل قبل ما الرقم يتحفظ في الحالة", () => {
    expect(setPrice.indexOf("chosenLines.current.add")).toBeLessThan(setPrice.indexOf("setItems("));
  });

  it("إعادة التسعير بتحترم chosenLines", () => {
    const reprice = slice("setItems((cur) =>\n      repriceUntouchedLines(", "// بيتسجل بعد التسعير");
    expect(reprice).toContain("chosenLines.current.has(lineKey(it))");
  });
});

describe("الحفظ بياخد البنود اللي الكتابات المعلّقة اتطبّقت عليها", () => {
  it("فيه مصدر واحد للبنود بعد الـwatchdog", () => {
    expect(SRC).toContain("const saveItems = itemsAtSave;");
  });

  it("ربط السطور الحرة بيشتغل على saveItems مش على قائمة الرندر القديم", () => {
    expect(SRC).toContain("linkFreeLinesToProducts(saveItems)");
    expect(SRC).not.toContain("linkFreeLinesToProducts(items)");
  });

  it("الفحوص اللي قبل الحفظ بتقرا نفس القائمة", () => {
    expect(SRC).toContain("if (saveItems.length === 0) {");
    expect(SRC).toContain("firstLineMissingPrice(saveItems)");
    expect(SRC).toContain("saveItems.some((it) => !(it.qty > 0))");
    expect(SRC).toContain("saveItems.some((it) => !(it.price > 0)");
  });
});

describe("الشاشة ما تقعش وتاخد الصفحة كلها", () => {
  it("شاشة الفاتورة ملفوفة بحارس محلي", () => {
    const render = slice("<InvoiceCrashGuard>", "</InvoiceCrashGuard>");
    expect(render).toContain("<NewInvoice");
  });

  it("الحارس بيسجّل الخطأ في سجل الأخطاء اللي على الجهاز", () => {
    const guard = slice("class InvoiceCrashGuard", "function NewInvoice()");
    expect(guard).toContain('logBoundaryError(error, "new-invoice")');
    expect(guard).toContain("getDerivedStateFromError");
    // وبيعرض طريق للفواتير بدل ما ياخد الشاشة
    expect(guard).toContain('t("الفواتير")');
  });
});

/**
 * **الرأس ما بيسيبش البنود** (٢٨ ديسمبر ٢٠٢٦، مينا: فاتورة اتعملت النهاردة على تليفونه وطلعت «بنود
 * الفاتورة مش على الجهاز»). الحفظ بيكتب الرأس في الطابور والقايمة، ونسخة الجهاز بعده — فأي وقوع
 * بينهم بيسيب الفاتورة رأس بلا بنود للأبد. الحارس بيمشي على كل طريق خروج بعد الحفظ.
 */
describe("نسخة الجهاز بتتأكد ببنودها قبل الخروج من الحفظ", () => {
  it("الحارس موجود في ملف الكاش وبيقرا المستند قبل ما يكتب", () => {
    const cache = readFileSync(resolve(process.cwd(), "src/lib/invoice-cache.ts"), "utf8");
    const at = cache.indexOf("export async function ensureInvoiceDocument");
    expect(at).toBeGreaterThan(-1);
    const body = cache.slice(at, cache.indexOf("export async function adoptSavedInvoice"));
    expect(body).toContain("readOfflineEntry<Invoice>(`invoice:${invoice.id}`, userId)");
    expect(body).toContain("have >= want.length");
    // ٣١ ديسمبر ٢٠٢٦: الكتابة بقت متأكدة بالقراءة (`writeOfflineEntryVerified`، ٢٨ ديسمبر).
    expect(body).toContain("writeOfflineEntryVerified(userId, `invoice:${invoice.id}`");
  });

  it("البنود اللي اتحفظت بتتسجّل مع الرأس لحظة نجاح الكتابة", () => {
    const at = SRC.indexOf('finalizeOrderSave(inv.id, "written")');
    expect(at).toBeGreaterThan(-1);
    // ٣١ ديسمبر ٢٠٢٦: التسجيل بقى أبعد من ٤٠٠ حرف بعد النداء (طرق الدفع والتعليقات بينهم)،
    // فالنافذة اتوسّعت بدل ما الحارس يتشال.
    const after = SRC.slice(at, at + 3000);
    expect(after).toContain("lastSavedDoc.current = {");
    expect(after).toContain("invoice_items: savedLines");
  });

  it("كل خروج بعد الحفظ بينادي الحارس", () => {
    const leave = SRC.slice(SRC.indexOf("const beforeLeaveSaved = () => {"), SRC.indexOf("// The question itself."));
    expect(leave).toContain("ensureInvoiceDocument(uid, doc.invoice, doc.lines)");
  });
});
