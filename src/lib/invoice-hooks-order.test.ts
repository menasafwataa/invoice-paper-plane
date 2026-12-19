import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * شاشة الفاتورة كانت **بتقع** من غير نت (١٩ ديسمبر ٢٠٢٦): `Rendered more hooks than during the
 * previous render`.
 *
 * السبب: `queuedReturns = useMemo(...)` كان بعد `if (!isLocal && invoiceRead.isPending) return …`
 * و`if (!invoice) return …`. أول رندر الـquery pending ⇒ الشاشة بترجع بدري وما بتوصلش للـhook؛
 * لما نسخة الجهاز توصل من IndexedDB الشاشة بتعدّي الـreturns وتوصل للـ`useMemo` ⇒ عدد الـhooks
 * بيتغيّر بين الرندرين ⇒ React توقع الشاشة قبل ما تعرض الفاتورة أو تطبعها.
 *
 * الحارس: مفيش أي hook بعد أول `return` شرطي جوه مكوّن الشاشة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

/** كل نداء hook في الملف، برقم السطر. */
const hooks = [...SRC.matchAll(/^\s*(?:const\s+(?:\[[^\]]*\]|\w+)\s*=\s*)?(use[A-Z]\w*)\(/gm)].map((m) => ({
  line: SRC.slice(0, m.index).split("\n").length,
  name: m[1]!,
}));

/** أول `return` شرطي جوه جسم المكوّن (بعد آخر hook في بدايته). */
const firstEarlyReturn = (() => {
  const re = /^\s{2}if \(.*\) \{\n\s{4}return /m;
  const m = re.exec(SRC);
  return m ? SRC.slice(0, m.index).split("\n").length : -1;
})();

describe("ترتيب الـhooks في شاشة الفاتورة", () => {
  it("فيه hooks اتلقّطت (الحارس نفسه شغال)", () => {
    expect(hooks.length).toBeGreaterThan(8);
  });

  it("مفيش hook بعد أول return شرطي", () => {
    expect(firstEarlyReturn).toBeGreaterThan(0);
    const after = hooks.filter((h) => h.line > firstEarlyReturn);
    expect(after.map((h) => `${h.line}:${h.name}`)).toEqual([]);
  });

  it("`queuedReturns` محسوب قبل الـreturns", () => {
    const line = hooks.find((h) => h.name === "useMemo" && SRC.split("\n")[h.line - 1]?.includes("queuedReturns"));
    expect(line).toBeTruthy();
    expect(line!.line).toBeLessThan(firstEarlyReturn);
  });
});
