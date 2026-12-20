/**
 * **قناة التحديث اتغيّرت بقرار مينا (٢٠ ديسمبر ٢٠٢٦): «لا احنا عايزين النسخه الثانيه تنزل عادي ليه
 * من امازون بس».**
 *
 * قبل كده كان القرار «التليفون بيتحدّث من أمازون وبس»، والاختبار ده كان بيمنع أي قراءة لـGitHub
 * releases في البرنامج كله. القرار ده صح **لنسخة أمازون**، لكنه كان بيخلّي النسخة العادية (اللي
 * بتتنزّل من صفحة الإصدارات وفيها إعلانات) ما تعرفش إن فيه أحدث.
 *
 * القاعدة دلوقتي — والاختبار ده حارس عليها:
 * - القراءة من GitHub موجودة، ومكانها واحد: `github-release.ts`.
 * - **نسخة المتجر ما بتسألش GitHub أبدًا** — ولا حتى طلب شبكة.
 * - `update-check` لسه بلا فحص تحديث للـAPK بتاع المتجر: نسخة المتجر بتتحدّث من المتجر.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { asksGithub } from "./github-release";

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts") && !name.endsWith(".test.tsx"))
      out.push(path);
  }
  return out;
};

const sources = walk("src");

describe("قناة التحديث", () => {
  it("قراءة releases من GitHub في ملف واحد بس: github-release.ts", () => {
    const readers = sources.filter((file) => /api\.github\.com/.test(readFileSync(file, "utf8")));
    expect(readers.map((f) => f.replace(/\\/g, "/"))).toEqual(["src/lib/github-release.ts"]);
  });

  it("نسخة المتجر ما بتسألش GitHub أبدًا، والنسخة العادية بتسأل", () => {
    expect(asksGithub("amazon", true)).toBe(false);
    expect(asksGithub("play", true)).toBe(false);
    expect(asksGithub("", true)).toBe(true);
    expect(asksGithub("", false)).toBe(false);
  });

  it("update-check مازالت بلا فحص تحديث للـAPK — الشريط الجديد في github-release", async () => {
    const mod = (await import("./update-check")) as Record<string, unknown>;
    expect(mod["checkForUpdate"]).toBeUndefined();
    expect(typeof mod["checkWebBuild"]).toBe("function");
  });
});
