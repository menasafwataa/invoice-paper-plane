import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * حارس م٤: أي استعلام تستورده شاشة لازم يكون له مسار محلي (نسخة الجهاز)، وإلا الشاشة تقف
 * أو تعرض أصفار لما مفيش نت — وده بالظبط اللي مينا شافه في شاشة التقارير.
 *
 * الحارس بيقرا الكود نصّياً (زي حارس money-sources): لكل `*Query` مستورد من `@/lib/data` في أي
 * route، لازم تعريفه في data.ts يحتوي على قراءة محلية. والقايمة اللي تحت مسموح بيها مؤقتاً وهي
 * شغل م٤ المتبقي — أي اسم جديد عليها بيكسر الاختبار.
 *
 * ملاحظة: الحارس بيتحقق من **وجود مسار محلي** بس. «هل للاستعلام قيمة افتراضية لما مفيش نسخة؟»
 * محتاج فحص لكل استعلام لوحده، لأن استدعاء withOfflineFallback بياخد وسايط موضعية كتير
 * (القيمة الافتراضية، مهلة الانتظار، اسم القائمة) وقراءة النص مش بتفرّق بينهم بثقة.
 */
const KNOWN_WITHOUT_LOCAL = new Set([
  "dataEpochQuery", // route.tsx — قشرة البرنامج
  // ملخص الرئيسية بقى ثابت بيرجع {} (النداء الشبكي اتشال في P62): مفيش قراءة أصلًا، فمفيش حاجة تعلّق.
  "homeSummaryQuery",
]);

// تعبيرات نمطية مش نصوص: الاستدعاء ممكن يكون withOfflineFallback<T>(...) بنوع عام، والنص الحرفي
// كان بيفوّته ويطلع false positive (اتصلح بعد ما ظهر في docCountsQuery وinvoiceReturnsQuery).
// `readAll(` قراءة من الجهاز بالمعنى الكامل: بتقرا المحفوظ وبتدمج الطابور (٢٥ ديسمبر ٢٠٢٦، vc282 —
// عدّاد المستندات بقى يقرا من الجهاز بس، فمكانش بيعدّي الحارس رغم إنه بقى أسرع مسار في البرنامج).
// `localDb*(` قراءة من قاعدة الجهاز (SQL على OPFS) — مسار محلي بالمعنى الكامل، زي `readAll(`
// (٣٠ ديسمبر ٢٠٢٦: `localDbPartyLastAtQuery` كان بيتقال عليه «مفيش مسار محلي» وهو بيقرا من القاعدة).
const LOCAL_TOKENS = [/withOfflineFallback[<(]/, /readAll\(/, /readSavedList\(/, /readOfflineEntry\(/, /readLinesMirror\(/, /isOfflineNow\(/, /localDb[A-Za-z0-9_]*\(/];

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

const dataSrc = readFileSync(join(process.cwd(), "src/lib/data.ts"), "utf8");

function definitionOf(name: string): string | null {
  const at = dataSrc.indexOf(`export const ${name} =`);
  if (at < 0) return null;
  const next = dataSrc.indexOf("\nexport ", at + 10);
  return dataSrc.slice(at, next < 0 ? undefined : next);
}

function callOf(body: string, fn: string): string {
  const at = body.indexOf(fn);
  if (at < 0) return "";
  let depth = 0;
  for (let i = at + fn.length - 1; i < body.length; i++) {
    if (body[i] === "(") depth++;
    else if (body[i] === ")") {
      depth--;
      if (depth === 0) return body.slice(at, i + 1);
    }
  }
  return body.slice(at);
}

const routeFiles = walk(join(process.cwd(), "src/routes")).filter((f) => f.endsWith(".tsx"));
const used = new Map<string, Set<string>>();
for (const file of routeFiles) {
  const src = readFileSync(file, "utf8");
  const re = /import\s*\{([^}]*)\}\s*from\s*"@\/lib\/data"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    for (const raw of m[1]!.split(",")) {
      const name = raw.trim().split(/\s+as\s+/)[0]!.trim();
      if (!name.endsWith("Query")) continue;
      const set = used.get(name) ?? new Set<string>();
      set.add(relative(process.cwd(), file));
      used.set(name, set);
    }
  }
}

describe("كل استعلام في شاشة له مسار محلي", () => {
  it("مفيش استعلام جديد من غير قراءة من الجهاز", () => {
    const offenders: string[] = [];
    for (const [name, files] of used) {
      if (KNOWN_WITHOUT_LOCAL.has(name)) continue;
      const body = definitionOf(name);
      if (!body) {
        offenders.push(`${name} (مش لاقي تعريفه في data.ts) — ${[...files].join(", ")}`);
        continue;
      }
      /**
       * **القراءة ممكن تكون في دالة بينادي عليها الاستعلام** (٣٠ ديسمبر ٢٠٢٦): `invoicesQuery` و
       * `paymentsQuery` بقوا `queryFn: readInvoiceRowsForQuery` — بلوك الكويري نفسه مافيهوش أي توكن
       * محلي، والقراءة من الجهاز جوه الدالة. الحارس كان بيقول «مفيش مسار محلي» وهو موجود. القاعدة زي
       * ما هي: لازم يكون في مسار محلي — بس بنقراه في المكان اللي بيتكتب فيه.
       */
      // أي دالة في data.ts بينادي عليها الاستعلام — مش بس اللي اسمها بيبدأ بـ`read`
      // (`invoicesWithLinesSinceQuery` بتنادي `invoicesWithLinesSinceRows`).
      const called = [...new Set([...body.matchAll(/\b([A-Za-z_$][\w$]{3,})\b/g)].map((m) => m[1]!))];
      const delegated = called
        .map((fn) => {
          const at = dataSrc.search(new RegExp(`(?:function|const) ${fn}\\s*[=(]`));
          return at < 0 ? "" : dataSrc.slice(at, at + 4000);
        })
        .join("\n");
      const haystack = `${body}\n${delegated}`;
      if (!LOCAL_TOKENS.some((t) => t.test(haystack))) offenders.push(`${name} — ${[...files].join(", ")}`);
    }
    expect(offenders).toEqual([]);
  });

  it("dataEpochQuery بيقرا البصمة من الجهاز أوفلاين (من غيرها نسخة السطور ما بتتقراش)", () => {
    const body = definitionOf("dataEpochQuery")!;
    expect(body).toContain("isOfflineNow(");
    expect(body).toContain("storedDataEpoch(");
    expect(body).toContain("setCurrentDataVersion(");
  });

  it("القايمة المسموح بيها مكتوبة ومراجعة (مش سايبة الباب مفتوح)", () => {
    // كل اسم في القايمة لازم يكون فعلاً مستخدم في شاشة، وإلا يتشال منها.
    for (const name of KNOWN_WITHOUT_LOCAL) expect(used.has(name)).toBe(true);
  });
});
