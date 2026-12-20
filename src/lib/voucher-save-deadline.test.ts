import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **زرار السند ما يقفش على «...»** (٢٠ ديسمبر ٢٠٢٦، مينا: سند قبض ٥٠٠ والزرار واقف على «...»).
 *
 * `settleSave` بيسقّف الانتظار بـ٣ ثواني عشان الشاشة ما تعلّقش، وبعده كان فيه سطر بيستنى نفس
 * الـpromise بلا سقف. الكتابة اللي بتعلّق (قراءة الجلسة أو مخزن بطيء) بتسيب الزرار على «...» للأبد.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");
const from = SRC.indexOf("const pay = async");
const pay = SRC.slice(from, SRC.indexOf("const saveEdit", from) > from ? SRC.indexOf("const saveEdit", from) : undefined);

describe("حفظ السند ما يعلّقش الزرار", () => {
  it("مفيش انتظار بلا سقف بعد settleSave", () => {
    expect(pay).not.toContain('const outcome = await write.catch(() => "saved" as const);');
    expect(pay).toContain('const outcome = done ? await write.catch(() => "saved" as const) : ("saved" as const);');
  });

  it("الحفظ بيسقّف الانتظار", () => {
    expect(pay).toContain("const done = await settleSave(write);");
    expect(pay).toContain("if (!done) stillWriting = true;");
  });

  it("الزرار بيقول إن الحركة اتحفظت على الجهاز وبيكمّل في الخلفية", () => {
    expect(pay).toContain("اتحفظ على الجهاز — وبيكمّل في الخلفية");
  });
});
