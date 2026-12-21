// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { peakOf, readAppMemory, readPeak, writePeak } from "./memory-usage";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("ذاكرة البرنامج على الجهاز", () => {
  beforeEach(() => {
    localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it("أعلى رقم بيتحفظ وبيزيد بس", () => {
    expect(peakOf(120, null)).toBe(120);
    expect(peakOf(90, 120)).toBe(120);
    expect(peakOf(150, 120)).toBe(150);
    expect(peakOf(null, 80)).toBe(80);
    expect(peakOf(0, 0)).toBe(0);
  });

  it("القراءة والكتابة في تخزين الجهاز", () => {
    expect(readPeak()).toBe(0);
    writePeak(137.4);
    expect(readPeak()).toBe(137);
  });

  it("برّه التطبيق مفيش رقم ومفيش كسر", async () => {
    expect(await readAppMemory()).toBeNull();
  });

  it("جوّه التطبيق: بيقرا pss من الـbridge ويسجّل الأعلى", async () => {
    const calls: string[] = [];
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      nativePromise: async (plugin: string, method: string) => {
        calls.push(`${plugin}.${method}`);
        return { pssMB: 96, javaMB: 30 };
      },
    };
    expect(await readAppMemory()).toBe(96);
    expect(calls).toEqual(["Memory.usage"]);
    expect(readPeak()).toBe(96);
  });

  it("إجابة فاضية من الـbridge مش رقم", async () => {
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      nativePromise: async () => null,
    };
    expect(await readAppMemory()).toBeNull();
    expect(readPeak()).toBe(0);
  });

  it("الشاشة بتعرض السطرين وبتنادي القراءة", () => {
    const settings = read("src/routes/_authenticated/settings.tsx");
    expect(settings).toMatch(/readAppMemory/);
    expect(settings).toContain("ذاكرة البرنامج");
    expect(settings).toContain("أعلى ذاكرة من آخر فتحة");
  });

  it("السطر بياخد totalPss من أندرويد والبلجن متسجل", () => {
    const plugin = read("android-apk/native/MemoryPlugin.java");
    expect(plugin).toMatch(/getTotalPss\(\)/);
    expect(plugin).toMatch(/@CapacitorPlugin\(name = "Memory"\)/);
    expect(read("android-apk/native/MainActivity.java")).toMatch(/registerPlugin\(MemoryPlugin\.class\)/);
  });
});
