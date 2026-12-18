import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WARM_STEPS } from "./warmup";

const WARMUP = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
const PARTIES = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");

describe("خطوة البنود القابلة للاستكمال بلا مهلة كلية", () => {
  it("الخطوة معلّمة resumable، وبالتالي مفيش سباق مهلة عليها", () => {
    // الفواتير نفسها بقت resumable كمان، فبنقصد خطوة البنود باسمها.
    const lines = WARM_STEPS.find((s) => s.label === "أصناف فواتير آخر سنة");
    expect(lines?.resumable).toBe(true);
    expect(WARM_STEPS.filter((s) => s.resumable).length).toBeGreaterThanOrEqual(2);
    expect(WARMUP).toContain("await (step.resumable");
    expect(WARMUP).toContain(": Promise.race([");
  });

});

describe("تحذير اختلاف السيرفر", () => {
  it("ما بيظهرش والتنزيل لسه ناقص", () => {
    expect(PARTIES).toContain("!downloadStillRunning");
    expect(PARTIES).toContain("leftUndone(storedUserId() ?? \"\")");
    expect(PARTIES).toContain("needsAnyDownload(storedUserId() ?? \"\")");
  });
});

describe("التقسيم التلاتي للشاشة", () => {
  const CARD = readFileSync(resolve(process.cwd(), "src/components/app/OfflineReadyCard.tsx"), "utf8");

  it("تلات حالات بأسمائها: جاهز للبيع · السجل نزل · النسخة كاملة", () => {
    expect(CARD).toContain("const readyToSell =");
    expect(CARD).toContain("const historyDown = done(\"كل الفواتير\");");
    expect(CARD).toContain("const fullCopy = done(\"أصناف فواتير آخر سنة\");");
    expect(CARD).toContain("جاهز للبيع أوفلاين — السجل بينزل في الخلفية");
    expect(CARD).toContain("جاهز للبيع أوفلاين والسجل نزل — بيكمّل بنود الفواتير");
    expect(CARD).toContain("النسخة كاملة على الموبايل");
  });

  it("الخطوات اللي خلصت بتتسجّل بالاسم", () => {
    const WARM = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
    expect(WARM).toContain("finishedLabels.push(step.label)");
    expect(WARM).toContain("finishedLabels: [...finishedLabels]");
  });
});
