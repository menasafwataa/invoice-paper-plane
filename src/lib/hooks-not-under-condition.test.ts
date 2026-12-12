import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * هوك جوّه `||` أو `&&` بيتنداه مرة ويتخطى مرة، فترتيب الهوكس بيتغيّر بين رندر ورندر. React بيحفظ
 * حالة كل هوك بمكانه في الترتيب: أول ما هوك يتخطى، كل الهوكس اللي بعده بتاخد حالة غيرها — قراءة
 * بيانات غلط أو شاشة تقع، حسب إصدار React.
 *
 * ملاحظة أمينة: جرّبت أعيد إنتاج الوقعة في بيئة الاختبار (React 19.2 + jsdom) وماحصلش throw — النسخة
 * دي مابترميش في الحالة دي. فالحماية هنا قاعدة ثابتة على الكود: مفيش نداء هوك جوه شرط منطقي في أي
 * شاشة، وده اللي كان ماسك العيبين قبل ما يوصلوا.
 */

const ROUTES = "src/routes/_authenticated";

/** أسطر فيها نداء هوك جوه `||` أو `&&` — الشكل اللي بيكسر ترتيب الهوكس. */
function offendersIn(file: string): string[] {
  const src = readFileSync(resolve(process.cwd(), file), "utf8");
  const out: string[] = [];
  src.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // تعليق
    // الهوك على يمين || أو && بيتخطى لما الشمال يحسم النتيجة. وعلى شمالهم بيتنداه دايمًا فمش مشكلة.
    const hookOnRight = /(\|\||&&)\s*[^;]*\buse[A-Z]\w*\s*\(/.test(line);
    // نفس الحكاية في التيرنري: فرع واحد بس بيتنفّذ.
    const hookInTernary = /\?[^:;]*\buse[A-Z]\w*\s*\(|:\s*\buse[A-Z]\w*\s*\(/.test(line);
    if (hookOnRight || hookInTernary) out.push(`${file}:${i + 1}`);
  });
  return out;
}

describe("مفيش هوك بيتنادى تحت شرط في الشاشات", () => {
  it("التقارير وكشف الحساب — العيبين اللي اتصلحوا", () => {
    expect(offendersIn(`${ROUTES}/reports.tsx`)).toEqual([]);
    expect(offendersIn(`${ROUTES}/statement.$kind.$id.tsx`)).toEqual([]);
  });

  it("وكل الشاشات التانية كمان", () => {
    const all = readdirSync(resolve(process.cwd(), ROUTES))
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) => offendersIn(`${ROUTES}/${f}`));
    expect(all).toEqual([]);
  });
});
