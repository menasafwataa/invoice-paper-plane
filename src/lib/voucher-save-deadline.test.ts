import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **زرار السند ما يقفش على «...»** (٢٠ ديسمبر ٢٠٢٦، مينا: سند قبض ٥٠٠ والزرار واقف على «...»).
 *
 * `settleSave` بيسقّف الانتظار بـ٣ ثواني عشان الشاشة ما تعلّقش، وبعده كان فيه سطر بيستنى نفس
 * الـpromise بلا سقف. الكتابة اللي بتعلّق (قراءة الجلسة أو مخزن بطيء) بتسيب الزرار على «...» للأبد.
 *
 * **الحارس اتحدّث ٢٠ ديسمبر ٢٠٢٦:** كان مثبّت السطر القديم بالحرف
 * (`const outcome = done ? await write.catch(() => "saved" as const) : ("saved" as const);`)،
 * وده كان السطر اللي بيمسح الفشل ويقول عليه «اتحفظ» — يعني حارس بيثبّت السلوك الغلط. بقى بيثبت
 * الشكل الصح: تلات حالات (`saved` · `queued` · `failed`)، ومفيش أي `await write` قبل ما
 * `settleSave` يقول خلص. والفحص على الكود من غير تعليقات.
 */
const SRC = stripComments(
  readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8"),
);
const from = SRC.indexOf("const pay = async");
const pay = SRC.slice(from, SRC.indexOf("const saveEdit", from) > from ? SRC.indexOf("const saveEdit", from) : undefined);

describe("حفظ السند ما يعلّقش الزرار", () => {
  it("مفيش انتظار بلا سقف بعد settleSave", () => {
    // الانتظار الوحيد على الكتابة بيحصل بعد `if (!done) continue` — يعني بعد ما السقف يحكم.
    const awaits = [...pay.matchAll(/await write\b/g)].map((m) => m.index ?? -1);
    expect(awaits.length).toBe(1);
    const capped = pay.indexOf("if (!done) continue;");
    expect(capped).toBeGreaterThan(-1);
    expect(awaits[0]).toBeGreaterThan(capped);
    // والسطر القديم اللي كان بيستنى بلا سقف ما يرجعش
    expect(pay).not.toContain("const outcome = await write.catch(");
  });

  it("الحالات التلاتة محفوظة: saved · queued · failed", () => {
    expect(pay).toContain('let outcome: "saved" | "queued" | "failed" = "saved";');
    expect(pay).toContain("outcome = await write;");
    expect(pay).toContain('outcome = "failed";');
    // من غير `queued` الـ`markMoneyCopyStale` ما بيتنادى والرصيد يبان محدّث وهو مش محدّث
    expect(pay).toContain('if (outcome === "queued") queued = true;');
    expect(pay).toContain("if (queued) markMoneyCopyStale();");
  });

  it("الحفظ بيسقّف الانتظار", () => {
    expect(pay).toContain("const done = await settleSave(write);");
    expect(pay).toContain("if (!done) stillWriting = true;");
  });

  it("الزرار بيقول إن الحركة اتحفظت على الجهاز وبيكمّل في الخلفية", () => {
    expect(pay).toContain("اتحفظ على الجهاز — وبيكمّل في الخلفية");
  });
});
