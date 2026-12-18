import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { withDeadline } from "./offline-errors";

/**
 * قاعدة مينا (١٧ ديسمبر): الشاشة ترسم من الجهاز فورًا، والشبكة تحدّث في الخلفية.
 *
 * «مش bug، ده البرنامج مش أوفلاين أصلًا» — ٣٠ شاشة من ٤١ كانت بتستنى الشبكة قبل أول رسم.
 * الاختبار ده بيحرس الحالتين اللي كانتا بتعلّق الشاشة فعليًا:
 *  ١) قراءة شبكة من غير أي سقف وقت (ممكن تفضل معلّقة للأبد).
 *  ٢) loader بيستنى القراءات قبل ما الشاشة ترسم.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const DATA = read("src/lib/data.ts");

/** كل تعريف استعلام في data.ts: الاسم والنص بتاعه. */
function queryDefinitions(): Map<string, string> {
  const out = new Map<string, string>();
  const parts = DATA.split("\nexport const ");
  for (const p of parts.slice(1)) {
    const name = p.split("=")[0]!.trim();
    if (!name.endsWith("Query")) continue;
    out.set(name, p);
  }
  return out;
}

describe("مفيش قراءة شبكة من غير سقف", () => {
  const defs = queryDefinitions();

  it("أربعة الاستعلامات اللي كانت بتعلّق للأبد بقى ليها مهلة ومسار جهاز", () => {
    for (const name of ["purchasePriceItemsQuery", "returnInvoicesQuery", "partyItemsQuery", "productMovementsQuery"]) {
      const body = defs.get(name);
      expect(body, `${name} مش موجود`).toBeTruthy();
      expect(body!, `${name} من غير سقف وقت`).toContain("withDeadline");
      // ولما السقف يعدي، الجهاز هو اللي يجاوب
      expect(body!, `${name} من غير مسار جهاز بعد المهلة`).toMatch(/fromDevice|FromDevice|purchasePricesFromDevice/);
    }
  });
});

describe("الـloader ما يستناش الشبكة قبل الرسم", () => {
  const routes = readdirSync(resolve(process.cwd(), "src/routes/_authenticated"))
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));

  it("شاشة التقارير بتبدأ القراءات في الخلفية وترسم فورًا", () => {
    const src = read("src/routes/_authenticated/reports.tsx");
    const at = src.indexOf("loader:");
    expect(at).toBeGreaterThan(-1);
    const body = src.slice(at, src.indexOf("component:", at));
    // مفيش انتظار: القراءات void، والـloader بيرجع فورًا
    expect(body).toContain("void qc.ensureQueryData");
    expect(body).not.toMatch(/Promise\.all\(\[\s*qc\.ensureQueryData/);
  });

  it("أي loader تاني في البرنامج ما بيستناش قراءة شبكة", () => {
    const offenders: string[] = [];
    for (const f of routes) {
      const src = read(`src/routes/_authenticated/${f}`);
      const at = src.indexOf("loader:");
      if (at === -1) continue;
      const body = src.slice(at, src.indexOf("component:", at) === -1 ? at + 2000 : src.indexOf("component:", at));
      // الشكل الممنوع: Promise.all([...ensureQueryData...]) أو await ensureQueryData
      if (/Promise\.all\(\[[\s\S]*?ensureQueryData/.test(body) || /await\s+qc\.ensureQueryData/.test(body)) {
        offenders.push(f);
      }
    }
    // الجرد ده مقصود يبان: الشاشات دي لسه بتستنى، وهي الجولة الجاية.
    // الجرد ده مقصود يبان: ٢٤ شاشة لسه بتستنى القراءات في الـloader، وهي الجولة الجاية.
    // القايمة دي مقفولة: أي شاشة جديدة تتحط هنا لازم تتحوّل للنمط الجديد بدل ما تتضاف للقايمة.
    // القايمة فضيت: كل شاشة بترسم من الجهاز فورًا وبتكمّل القراءات في الخلفية.
    expect(offenders).toEqual([]);
  });
});

describe("السقف بيشتغل فعلًا، مش مكتوب بس", () => {
  it("قراءة معلّقة بترجع بعد المهلة، مش بتفضل مستنية", async () => {
    const started = Date.now();
    const never = new Promise<string>(() => undefined);
    const result = await withDeadline(never, 150);
    const took = Date.now() - started;
    expect(result).toBeNull();
    // قاعدة مينا: الشاشة ترسم في أقل من نص ثانية — القراءة المعلّقة ما تاخدش أكتر من مهلتها.
    expect(took).toBeLessThan(500);
  });
});

describe("«متصل والنت ميت» مش استنى", () => {
  it("isOfflineNow بترجّع true بعد فشل شبكة حتى لو navigator.onLine = true", async () => {
    const { isOfflineNow, noteLinkDownForTests } = await import("./offline-cache");
    const original = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    try {
      expect(isOfflineNow()).toBe(false);
      // محاولة شبكة فشلت للتوّ: الرابط واقع ٢٠ ثانية
      noteLinkDownForTests();
      expect(isOfflineNow()).toBe(true);
    } finally {
      Object.defineProperty(navigator, "onLine", { value: original, configurable: true });
    }
  });
});
