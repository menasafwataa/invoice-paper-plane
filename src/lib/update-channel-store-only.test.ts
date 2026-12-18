/**
 * قناة التحديث قناة واحدة: **متجر أمازون**.
 *
 * قرار مينا المسجّل: أمازون هو القناة الرسمية للتحميل والتحديث، والمتجر بيتولّى تحديث النسخة اللي
 * جاية منه. كان في فحص تاني بيقرا GitHub releases وبيوري للمستخدم زرار تحديث بيودّيه ينزّل APK من
 * عندنا — ده مخالف للقرار، وبيخلّي المستخدم ينزّل نسخة مش من المتجر (وممكن بمفتاح توقيع تاني).
 *
 * الاختبار ده حارس على القرار: مفيش قراءة لـGitHub releases في البرنامج، ومفيش زرار بيودّي على
 * ملف APK بتاعنا. لو رجع تاني، الاختبار يفشل قبل ما يوصل لمينا.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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
  it("مفيش أي قراءة لـGitHub releases في البرنامج", () => {
    const offenders = sources.filter((file) => {
      const text = readFileSync(file, "utf8");
      return /api\.github\.com|releases\/latest\/download|releases\?per_page/.test(text);
    });
    expect(offenders).toEqual([]);
  });

  it("مفيش تنزيل APK من عندنا: مفيش زرار بيبعت على ملف .apk", () => {
    const offenders = sources.filter((file) => /\.apk\b/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("update-check مابقتش بتصدّر فحص تحديث لنسخة الـAPK", async () => {
    const mod = (await import("./update-check")) as Record<string, unknown>;
    expect(mod["checkForUpdate"]).toBeUndefined();
    // اللي بيفضل هو فحص نسخة المتصفح: الصفحة بتتحدّث لوحدها بإعادة تحميل، مفيش ملف يتنزّل.
    expect(typeof mod["checkWebBuild"]).toBe("function");
  });
});
