import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **شاشة الاستيراد ما تقولش نفس الحاجة مرتين** (٢٠ ديسمبر ٢٠٢٦).
 *
 * قايمة «اللي هيحصل عند الاستيراد» كان فيها سطرين ورا بعض بنفس المعنى: «الصفوف بتتسجل على دفعات:
 * لو النت اتقطع في النص… بيكمل من مكانه وما بيكررش أي صف» و«لو اتقطع النت في النص، كمّل من نفس
 * الملف — بيكمل من مكانه ومش هيتكرر أي صف». السطر المكرر بيدّي إحساس إن فيه معلومتين، والمستخدم
 * بيقرا نفس الحاجة مرتين في أخطر شاشة في البرنامج.
 *
 * الحارس بيمنع أي سطر يتكرر في القايمة دي، مش بس السطر ده.
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/import-legacy.tsx"), "utf8");

describe("نص شاشة استيراد البرنامج القديم", () => {
  it("مفيش سطرين متطابقين في «اللي هيحصل عند الاستيراد»", () => {
    const start = src.indexOf("اللي هيحصل عند الاستيراد");
    expect(start).toBeGreaterThan(0);
    const list = src.slice(start, src.indexOf("</ul>", start));
    const lines = [...list.matchAll(/<li>\{t\("([^"]+)"\)\}<\/li>/g)].map((m) => m[1]!);
    expect(lines.length).toBeGreaterThan(2);
    expect(new Set(lines).size).toBe(lines.length);
  });

  it("طريق الرجوع مكتوب على الشاشة", () => {
    // الاستيراد بيضيف ومابيمسحش، فالرجوع = حذف بياناتي ثم استعادة نسخة ما-قبل-الاستيراد.
    // السطر ده كان ناقص: الطريق موجود وشغال بس محدش يعرفه.
    expect(src).toContain("حذف بياناتي");
    expect(src).toContain("استعادة النسخة اللي اتاخدت قبل الاستيراد");
  });
});
