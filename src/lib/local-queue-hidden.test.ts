import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { purgeLegacyQueue } from "./queue-purge";
import { setLocalOnly } from "./local-only";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس «مفيش طابور إرسال في الوضع المحلي» (٢٠ ديسمبر ٢٠٢٦، مينا): مفيش بانر، مفيش سجل، مفيش
 * «مستند مش بيتبعت»، مفيش «جرّب تاني»، ومفيش أي نص بيوعد بإرسال — على مستوى الريبو كله.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|ts)$/.test(name) && !/\.(test|orig)\./.test(name)) out.push(full);
  }
  return out;
}

/** كل ملف بيقول «مش بيتبعت» لازم يكون بيمنع نفسه في الوضع المحلي. */
const QUEUE_PHRASES = ["مستند مش بيتبعت", "مش بتتبعت", "مش بيتبعت — محتاجة تدخل"];

describe("مفيش طابور إرسال في الوضع المحلي", () => {
  it("كل ملف بيعرض «مش بيتبعت» بيمنع نفسه في الوضع المحلي", () => {
    const offenders: string[] = [];
    for (const file of walk(resolve(process.cwd(), "src"))) {
      const src = readFileSync(file, "utf8");
      if (!QUEUE_PHRASES.some((p) => src.includes(p))) continue;
      // تعليقات بس في طبقة البيانات مش نص على الشاشة.
      if (file.endsWith("src/lib/pending.ts")) continue;
      if (!src.includes("isLocalOnly")) offenders.push(file.replace(process.cwd() + "/", ""));
    }
    expect(offenders).toEqual([]);
  });

  it("شاشة المستندات المعلّقة ما بتفتحش ولا بتترسم في الوضع المحلي", () => {
    expect(read("src/components/app/PendingWritesDialog.tsx")).toContain("if (isLocalOnly()) return null;");
    expect(read("src/routes/_authenticated/route.tsx")).toContain("open={showPendingWrites && !isLocalOnly()}");
    expect(read("src/routes/_authenticated/route.tsx")).toContain("refusedDocs > 0 && !isLocalOnly()");
  });

  it("التنضيف بيشيل صف الطابور بس، وبيسيب أي مستند ملوش سجل محفوظ", () => {
    const src = read("src/lib/queue-purge.ts");
    expect(src).toContain("if (!onDevice) {");
    expect(src).toContain("report.kept.push(row.localId)");
    // **مش `removeQueued`**: ده بيكتب في `oqueue-deleted-v1`، والقارئ يعتبر المستند متمسوح
    // (٢٥ ديسمبر ٢٠٢٦ — الفواتير كانت تختفي بعد فتح شاشة التقارير).
    expect(src).toContain("dropLocalQueued(userId, [row.localId])");
    expect(stripComments(src)).not.toContain("removeQueued(userId, row.localId)");
    // مفيش حذف لمستند من قايمة الفواتير في التنضيف.
    expect(stripComments(src)).not.toContain("forgetInvoice");
    expect(stripComments(src)).not.toContain("invoice_delete");
  });

  it("التنضيف ما بيعملش حاجة بره الوضع المحلي", async () => {
    setLocalOnly(false);
    const report = await purgeLegacyQueue("user-x");
    expect(report).toEqual({ dropped: [], kept: [], stockCounts: [] });
    setLocalOnly(true);
    setLocalOnly(false);
  });
});
