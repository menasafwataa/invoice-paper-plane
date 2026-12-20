import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * المستند اللي ما اتبعتش لازم يبقى قابل للوصول من الشاشة.
 *
 * مينا (١٧ ديسمبر): شريط أحمر مكتوب عليه «١١ فاتورة مش بتتبعت ومحتاجة تدخل منك — السبب مكتوب عليها»،
 * داس عليه فمفتحش حاجة. «الشريط شكله زرار ومش بيفتح — ده أسوأ من إنه ما يكونش موجود».
 * وكارت الفاتورة كان بيعرض السطر الرمادي اللي فيه سبب السيرفر جوه شرط lastError، فلو السيرفر
 * رجّع نص خام من غير ما يتطابق مع أي نمط عربي السطر ما كانش يظهر خالص.
 */
// بنشيل التعليقات (/* */ و //) قبل أي بحث نصّي: التعليق اللي بيشرح الجملة مش مكان ليها في الشاشة.
const stripComments = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const ROUTE = read("src/routes/_authenticated/route.tsx");
const HOME = read("src/routes/_authenticated/index.tsx");
const INVOICES = read("src/routes/_authenticated/invoices.tsx");
const DIALOG = read("src/components/app/PendingWritesDialog.tsx");

describe("شريط «مش بتتبعت» بيفتح قايمة", () => {
  it("الشريط الأحمر ثابت في الصفحة (مش toast) وبيفتح القايمة", () => {
    const at = ROUTE.indexOf("refusedDocs > 0 &&");
    expect(at).toBeGreaterThan(-1);
    const chunk = ROUTE.slice(at, at + 700);
    // زرار حقيقي في الصفحة، مش تنبيه عابر بيختفي قبل اللمس
    expect(chunk).toContain("<button");
    expect(chunk).toContain("setShowPendingWrites(true)");
    // **النص الحالي** (١٩ ديسمبر ٢٠٢٦): «{n} مستند مش بيتبعت ومحتاج تدخل منك — اضغط تشوف السبب».
    // التست كان مثبّت على صيغة قديمة، والشريط نفسه بيفتح القايمة زي ما هو.
    expect(chunk).toContain("مش بيتبعت");
    // والشريط القديم (toast) اتشال
    expect(ROUTE).not.toContain("toast.error(t(\"{n} فاتورة مش بتتبعت");
  });

  it("عدد المستندات المرفوضة بيتحدّث مع الطابور", () => {
    expect(ROUTE).toContain("setRefusedDocs(refused())");
    expect(ROUTE).toContain("q.stuck || q.lastError");
  });

  it("الراوتر بيسمع لحدث مشترك يفتح القايمة من أي شاشة", () => {
    expect(ROUTE).toContain('window.addEventListener("open-pending-writes"');
    expect(ROUTE).toContain('window.removeEventListener("open-pending-writes"');
  });

  it("سطر «شامل N مستند لسه ما اترفعش» على الرئيسية زرار بيفتح القايمة مش نص ميت", () => {
    // **بنقرا الـJSX مش النص الخام** (٢٠ ديسمبر ٢٠٢٦): كوميت 737d068 حط تعليق فوق الزرار فيه نفس
    // الجملة («مينا: شامل ٤ مستند لسه ما اترفعش»)، والحارس القديم كان بيدوّر على أول ظهور للجملة في
    // الملف كله فلاقاها جوّه التعليق ووقع. دلوقتي بنشيل التعليقات الأول وبندوّر على عنصر <button>
    // نفسه اللي جوّاه النص: التعليقات مش بتأثر، والحارس فضل بيتأكد إن الزرار مربوط بالحدث.
    const source = stripComments(HOME);
    const buttons = [...source.matchAll(/<button\b[\s\S]*?<\/button>/g)].map((m) => m[0]);
    const lineButtons = buttons.filter((b) => b.includes("لسه ما اترفعش"));
    expect(lineButtons.length, "لازم يبقى فيه <button> على الرئيسية جوّاه سطر «لسه ما اترفعش»").toBe(1);
    const lineButton = lineButtons[0];
    // زرار حقيقي مربوط بالحدث، مش نص ميت
    expect(lineButton).toContain("onClick");
    expect(lineButton).toContain("open-pending-writes");
    // ومفيش نسخة تانية من الجملة مرميّة كنص بره أي زرار
    const occurrences = source.split("لسه ما اترفعش").length - 1;
    expect(occurrences, "نسخة من الجملة مرميّة كنص بره الزرار").toBe(lineButtons.length);
  });
});

describe("قايمة المعلّق فيها كل حاجة مينا طلبها", () => {
  it("اسم ورقم وتاريخ ومبلغ ونص السيرفر الخام", () => {
    expect(DIALOG).toContain("party_name");
    expect(DIALOG).toContain("q.invoice.number");
    expect(DIALOG).toContain("formatDateTime");
    expect(DIALOG).toContain("<Money");
    expect(DIALOG).toContain("q.lastErrorRaw");
  });

  it("النص الخام بيتعرض زي ما هو (مش مترجم عبر shownSendProblem)", () => {
    const at = DIALOG.indexOf("q.lastErrorRaw ? (");
    expect(at).toBeGreaterThan(-1);
    const chunk = DIALOG.slice(at, at + 500);
    expect(chunk).toContain("{q.lastErrorRaw}");
    expect(chunk).not.toContain("shownSendProblem(q.lastErrorRaw)");
    // dir="auto": النص الخام ممكن يكون إنجليزي من السيرفر أو عربي (سبب رفض التحويل) — الاتنين يتقروا.
    expect(chunk).toContain('dir="auto"');
  });

  it("«جرّب تاني» لكل واحد و«جرّب الكل» و«انسخ الأسباب»", () => {
    expect(DIALOG).toContain("حاول تاني");
    expect(DIALOG).toContain("جرّب الكل");
    expect(DIALOG).toContain("انسخ الأسباب");
    expect(DIALOG).toContain("retryQueued(userId, q.localId)");
    expect(DIALOG).toContain("navigator.clipboard.writeText");
  });
});

describe("كارت الفاتورة بيعرض سبب السيرفر حتى لو lastError فاضي", () => {
  it("شرط السطر الرمادي على lastError أو lastErrorRaw", () => {
    const cond = "((inv as PendingInvoice).lastError || (inv as PendingInvoice).lastErrorRaw) &&";
    expect(INVOICES).toContain(cond);
  });
});
