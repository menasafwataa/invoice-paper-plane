import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { LANGUAGES, SELECTABLE_LANGUAGES } from "./i18n";

/**
 * حارس الترجمة (٣٠ ديسمبر ٢٠٢٦).
 *
 * الإنجليزي كان مقفول من القايمة (١٨ ديسمبر) لأن `en.json` كان ناقص مفاتيح، والناقص بيطلع عربي
 * جوه شاشة إنجليزية. الاختبار ده بيفشل لو أي `t("...")` في الكود مالوش ترجمة إنجليزية، أو لو
 * الترجمة فاضية، أو لو الـplaceholders اتغيّرت — يعني مفتاح جديد مايعدّيش من غير ترجمة.
 */

const SRC = "src";
const LOCALES = "src/lib/locales";

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** يفكّ escapes الشكل النصّي في الكود، فالمفتاح يطلع زي ما `t` بتقراه. */
function unescapeLiteral(literal: string): string {
  const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0" };
  return literal
    .slice(1, -1)
    .replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_all, esc: string) =>
      esc.length === 5 ? String.fromCharCode(parseInt(esc.slice(1), 16)) : (escapes[esc] ?? esc),
    );
}

/** أول وسيط نصّي لنداء `t(...)` — نفس الشكل اللي `t` بتقراه كمفتاح. */
function keysInSource(): Map<string, string[]> {
  const call = /(?<![\w.$])t\(\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g;
  const keys = new Map<string, string[]>();
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(call)) {
      const literal = match[1];
      if (!literal) continue;
      const key = unescapeLiteral(literal);
      const seen = keys.get(key);
      if (seen) seen.push(file);
      else keys.set(key, [file]);
    }
  }
  return keys;
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** النصوص اللي فيها حروف عربي مقصودة في الترجمة الإنجليزية (بادئة أرقام الفواتير المستوردة، واسم اللغة بخطها). */
const ARABIC_ALLOWED_IN_ENGLISH = [
  "أرقام الفواتير المستوردة تبدأ بـ ق- وبعدها ترقيم فواتيرك الجديدة يكمل بعد آخر رقم مستورد.",
  "فارسی",
];

describe("تغطية الترجمة الإنجليزية", () => {
  const en = JSON.parse(readFileSync(join(LOCALES, "en.json"), "utf8")) as Record<string, string>;
  const used = keysInSource();

  it("كل نص ظاهر في الكود له ترجمة إنجليزية مش فاضية", () => {
    const missing = [...used.entries()]
      .filter(([key]) => !String(en[key] ?? "").trim())
      .map(([key, files]) => `${key} — ${files[0]}`);
    expect(missing).toEqual([]);
  });

  /**
   * **جمل مبنية بـtemplate string وعربيها برّه `t()`** (٣٠ ديسمبر ٢٠٢٦).
   *
   * «3 أصناف» جوه جملة إنجليزية كانت بتيجي من قوالب زي `` `${n} صنف` ``. الحارس بيفشل على أي
   * قالب في الشاشات (routes/components) فيه عربي في **نص القالب نفسه** — العربي اللي جوّه `t()`
   * محسوب ومش مشكلة.
   *
   * الاستثناءات دي مقصودة: أرقام قياس/تشخيص بتظهر في لوحة القياسات بس، وأسماء ملفات بتتصدّر
   * بالعربي. أي قالب جديد بيتكتب لازم يعدّي من `t()`.
   */
  const TEMPLATE_ALLOWED = [
    '`النسخة ناقصة: ${built.missing.join("، ") || "جداول ما اتقرتش"}`',
    "`-قبل-استيراد-${cairoDay(new Date())}`",
    '`صفر على ${pending.length} صنف كان فيهم رصيد — ${ok ? "اتأكد" : "اتلغى"}`',
    '`مفيش فروق · معدود ${countedIds.length} · ${countedIds .slice(0, 3) .map((id) => `${id}: ${Number(counts[id])}`) .join(" · ")}`',
    '`مدخلات ${Object.keys(counts).length} · تغييرات ${changes.length} · ${changes .slice(0, 3) .map((p) => `${p.name}: ${Number(p.qty)}→${counts[p.id]}`) .join(" · ")}`',
    "`${p.name} · مطلوب ${counts[p.id] ?? 0} · النظام ${Number(p.qty)}`",
    '`فشل ${names.length}: ${names.slice(0, 5).join(" · ")} — ${why}`',
    "`وقت العدّ ما اتسجلش لـ${countTimesMissed.length} صنف`",
    '`اتكتب ${written ?? "فشل"} · ${changes .slice(0, 3) .map((p) => `${p.name}: ${qtyText(afterRows.find((x) => x.id === p.id)?.qty)}`) .join(" · ")}`',
    "`${product?.name ?? id} · مكتوب ${typed} · وحدة ${unitNow} · معامل ${factor ?? 1} · أساسي ${base} · النظام ${systemQty}`",
    '`أصناف ${shownProducts.length} · معروض ${rows.length} · بناء القايمة ${took}ms · رسم ${renderCount.current} · وضع ${narrowed(shownView) ? "فرع" : "كل الفروع"} · بحث ${s ? "نعم" : "لا"}`',
    "`فهرس الطرف اتبنى تاني (${out.reason}) · ${out.docsRead} مستند`",
    '`فتح الفاتورة ${Math.round(now - openedAt.current)}ms${isLocal ? " · جهاز" : ""}`',
    "`بنود ${items.length} · رسم ${took}ms`",
    "`فتح تعديل ${Math.max(0, Math.round(now - at))}ms · بنود ${editing.invoice_items?.length ?? 0}`",
    "`العملاء-اللي-عليهم-فلوس-${cairoDay(new Date())}.xlsx`",
  ];

  it("مفيش عربي في قالب نصي برّه t() في الشاشات", () => {
    const arabic = /[\u0600-\u06FF]/;
    const offenders: string[] = [];
    for (const dir of [join(SRC, "routes"), join(SRC, "components")]) {
      for (const file of sourceFiles(dir)) {
        const text = readFileSync(file, "utf8");
        const source = ts.createSourceFile(
          file,
          text,
          ts.ScriptTarget.Latest,
          true,
          ts.ScriptKind.TSX,
        );
        const visit = (node: ts.Node) => {
          if (ts.isTemplateExpression(node)) {
            const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
            if (
              parts.some((part) => arabic.test(part)) &&
              !TEMPLATE_ALLOWED.includes(node.getText().replace(/\s+/g, " "))
            ) {
              offenders.push(`${file}: ${node.getText().replace(/\s+/g, " ").slice(0, 90)}`);
            }
          } else if (ts.isNoSubstitutionTemplateLiteral(node) && arabic.test(node.text)) {
            if (!TEMPLATE_ALLOWED.includes(node.getText().replace(/\s+/g, " ")))
              offenders.push(`${file}: ${node.getText().slice(0, 90)}`);
          }
          ts.forEachChild(node, visit);
        };
        visit(source);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("كلمات العدد في arabicCount كلها في القاموس (مفيش كلمة عربية جوه جملة إنجليزية)", () => {
    const call = /arabicCount\(\s*[^,]+,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"/g;
    const missing: string[] = [];
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, "utf8").matchAll(call)) {
        for (const word of match.slice(1)) {
          if (!String(en[word] ?? "").trim()) missing.push(`${word} — ${file}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("الـplaceholders زي ما هي بين العربي والإنجليزي", () => {
    const broken = Object.entries(en)
      .filter(
        ([key, value]) => placeholders(key).join(",") !== placeholders(String(value)).join(","),
      )
      .map(([key]) => key);
    expect(broken).toEqual([]);
  });

  it("مفيش نص عربي بيسرّب في الشاشة الإنجليزية", () => {
    const arabic = /[\u0600-\u06FF]/;
    const leaking = Object.entries(en)
      .filter(
        ([key, value]) => arabic.test(String(value)) && !ARABIC_ALLOWED_IN_ENGLISH.includes(key),
      )
      .map(([key]) => key);
    expect(leaking).toEqual([]);
  });

  it("الإنجليزي في القايمة، والعربي أول واحد وافتراضي", () => {
    const codes = SELECTABLE_LANGUAGES.map((l) => l.code);
    expect(codes).toContain("en");
    expect(codes[0]).toBe("ar");
    for (const language of SELECTABLE_LANGUAGES) {
      if (language.code === "ar") continue;
      const file = join(LOCALES, `${language.code}.json`);
      expect(Object.keys(JSON.parse(readFileSync(file, "utf8")) as object).length).toBeGreaterThan(
        0,
      );
    }
  });

  it("كل لغة في LANGUAGES ليها اتجاه ولوكال صالحين", () => {
    for (const language of LANGUAGES) {
      expect(["rtl", "ltr"]).toContain(language.dir);
      expect(language.locale.length).toBeGreaterThan(1);
    }
    expect(LANGUAGES.find((l) => l.code === "en")?.dir).toBe("ltr");
    expect(LANGUAGES.find((l) => l.code === "ar")?.dir).toBe("rtl");
  });
});
