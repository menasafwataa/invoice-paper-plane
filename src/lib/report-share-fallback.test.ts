import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard, legacyCopyText, reportShareAction, shareText } from "./share";

/**
 * **زرار «مشاركة» في التقارير ما بيعملش أي حاجة** (٢٧ ديسمبر ٢٠٢٦، عيب #١٤): على متصفح مفيهوش
 * `navigator.share` ولا Clipboard API، الزرار كان بيقف ساكت — لا نافذة، لا توست، والحافظة فاضية.
 *
 * القاعدة اللي التست بيثبّتها:
 *   • النسخ بيجرّب Clipboard API، وبعدها `execCommand("copy")` (شغال في المتصفحات القديمة والـWebView).
 *   • `shareText` ما بترميش أبدًا: بترجّع `copied` أو `failed` صريحة.
 *   • الشاشة بتفتح حوار فيه النص + «نسخ» + «تنزيل PDF» لأي نتيجة مش «اتشارك»، و«اتقفلت» ليها كلمة بس.
 */
describe("النسخ على أي متصفح", () => {
  const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const realExec = Object.getOwnPropertyDescriptor(document, "execCommand");

  afterEach(() => {
    if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
    else delete (navigator as unknown as Record<string, unknown>)["clipboard"];
    if (realExec) Object.defineProperty(document, "execCommand", realExec);
    else delete (document as unknown as Record<string, unknown>)["execCommand"];
  });

  const setClipboard = (impl: unknown) =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: impl,
    });

  it("بيستخدم Clipboard API لما تكون موجودة", async () => {
    const writeText = vi.fn(async () => undefined);
    setClipboard({ writeText });
    expect(await copyToClipboard("نص")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("نص");
  });

  it("لو Clipboard API رفضت، بيcopي بالطريق القديم", async () => {
    setClipboard({ writeText: vi.fn(async () => Promise.reject(new Error("denied"))) });
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: exec,
    });
    expect(await copyToClipboard("نص")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
  });

  it("لو الاتنين مش موجودين، بيرجّع false بدل ما يسكت", async () => {
    delete (navigator as unknown as Record<string, unknown>)["clipboard"];
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    expect(await copyToClipboard("نص")).toBe(false);
    expect(legacyCopyText("نص")).toBe(false);
  });
});

describe("مشاركة نص التقرير", () => {
  const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const realShare = Object.getOwnPropertyDescriptor(navigator, "share");

  beforeEach(() => {
    delete (navigator as unknown as Record<string, unknown>)["share"];
  });
  afterEach(() => {
    if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
    else delete (navigator as unknown as Record<string, unknown>)["clipboard"];
    if (realShare) Object.defineProperty(navigator, "share", realShare);
    else delete (navigator as unknown as Record<string, unknown>)["share"];
  });

  it("من غير navigator.share: بينسخ ويرجّع «copied»", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
    expect(await shareText("تقرير")).toBe("copied");
  });

  it("من غير مشاركة ولا نسخ: «failed» صريحة، مش استثناء", async () => {
    delete (navigator as unknown as Record<string, unknown>)["clipboard"];
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    await expect(shareText("تقرير")).resolves.toBe("failed");
  });

  it("مشاركة النظام لما تكون موجودة", async () => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      writable: true,
      value: vi.fn(async () => undefined),
    });
    expect(await shareText("تقرير")).toBe("shared");
  });
});

describe("قرار الشاشة بعد المحاولة", () => {
  it("اتشارك: مفيش حوار", () => {
    expect(reportShareAction("shared")).toBe("shared");
  });

  it("اتقفلت: كلمة بس، مفيش حوار فوقيها", () => {
    expect(reportShareAction("cancelled")).toBe("cancelled");
  });

  it("اتنسخ أو فشل: لازم يفتح البديل (نص + نسخ + PDF)", () => {
    expect(reportShareAction("copied")).toBe("fallback");
    expect(reportShareAction("failed")).toBe("fallback");
  });
});

/** الشاشة نفسها: الزرار بينادي المسار الجديد، والحوار جواه نسخ وتنزيل. */
describe("شاشة التقارير (من الكود)", () => {
  const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/reports.tsx"), "utf8");

  it("الزرار بينادي shareReport، مش shareText لوحده", () => {
    expect(SRC).toContain("onClick={() => void shareReport()}");
    expect(SRC).toContain("reportShareAction(");
    // الحالة القديمة: «اتنسخ بس» كان بيفتح الحوار، و«فشل» كان توست بس — يعني سكوت في متصفحات.
    expect(SRC).not.toContain('if (r === "copied") setSharePreview(text());');
  });

  it("الحوار فيه نسخ وتنزيل PDF", () => {
    expect(SRC).toContain('t("نسخ التقرير")');
    expect(SRC).toContain('t("تنزيل PDF")');
    expect(SRC).toContain("copyToClipboard(sharePreview");
    expect(SRC).toContain("void pdf()");
  });

  it("لو تجهيز النص نفسه وقع، بينزّل PDF ويقول", () => {
    expect(SRC).toContain("تعذر تجهيز نص التقرير");
    expect(SRC).toContain("await pdf();");
  });
});
