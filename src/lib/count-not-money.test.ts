import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * عدد مش فلوس.
 *
 * تلات مرات نفس الغلطة: «{n} سند» في السندات، «معروض {a} من {b}» في العملاء، وسطر مشابه في
 * الدفعات — كلهم عدّاد (`.length`) عدّى على `formatMoney`، فطلع عدد السندات بالفواصل العشرية
 * وكأنه مبلغ. العيب مش في الرقم، العيب في إن الاتنين بيتنسّقوا بنفس الدالة.
 *
 * الحاجز ده بيمنع الصنف كله من الرجوع: أي `formatMoney(...)` جواه `.length` أو `count` أو
 * `Count` بيفشل التِست. العدّاد بياخد `String(n)` أو `formatQty(n)`، والمبلغ هو الوحيد اللي
 * بياخد `formatMoney`.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe("العدّاد مش مبلغ", () => {
  it("مفيش عدّاد بيتنسّق كفلوس", () => {
    const bad: string[] = [];
    for (const file of [...walk("src/routes"), ...walk("src/components"), ...walk("src/lib")]) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/formatMoney\(([^)]*)/g)) {
          const arg = m[1] ?? "";
          if (/\.length|[^a-zA-Z]count|Count/.test(arg)) bad.push(`${file}:${i + 1} — formatMoney(${arg.trim()})`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});

/**
 * الكمية كمان مش مبلغ — والقاعدة اسمية.
 *
 * «١٠ كرتونة» بتنسيق فلوس تطلع «١٠٫٠٠» أو بفواصل، وده بيوهم إن الرقم مبلغ. القاعدة بتفشل لما
 * الحجة **اسمها كمية صريح** (`qty`, `pieces`, `weight`, `stock` …)، وبنسيب أي تعبير فيه حساب
 * (`qty * price`) لأنه مبلغ فعلاً. اتطبقت على ٩ مواضع كانت بتعرض كمية كفلوس في المخازن
 * والطلبيات ومعامل التحويل وبحث الأصناف.
 */
const QUANTITY_NAME = /(^|[^a-zA-Z])(qty|quantity|pieces|meters|weight|stock|remaining)([^a-zA-Z]|$)/;

describe("الكمية مش مبلغ", () => {
  it("مفيش كمية اسمها صريح بتتنسّق كفلوس", () => {
    const bad: string[] = [];
    for (const file of [...walk("src/routes"), ...walk("src/components"), ...walk("src/lib")]) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/formatMoney\(([^)]*)/g)) {
          const arg = (m[1] ?? "").trim();
          // حساب جواه كمية = مبلغ، مش كمية
          if (/[*/]/.test(arg)) continue;
          if (QUANTITY_NAME.test(arg)) bad.push(`${file}:${i + 1} — formatMoney(${arg})`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});

describe("طبقة البيانات مبتبنيش نص فلوس بإيدها", () => {
  /**
   * إشعار «فاتورة كبيرة» كان بيبني المبلغ بـ`toFixed(2)`: «300.00» من غير وحدة، وبأرقام
   * إنجليزي وبلا فواصل، في إشعار بيقراه المدير على الموبايل. أي مبلغ في طبقة البيانات لازم
   * يعدّي على `moneyWithCurrency` زي أي شاشة.
   */
  it("مفيش toFixed في src/lib/data.ts", () => {
    const src = readFileSync("src/lib/data.ts", "utf8");
    const hits = [...src.matchAll(/.*toFixed\(.*/g)].map((m) => m[0].trim());
    expect(hits).toEqual([]);
  });
});
