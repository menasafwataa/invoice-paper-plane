import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WARM_STEPS } from "./warmup";

const WARMUP = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
const PARTIES = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");

describe("خطوة البنود القابلة للاستكمال بلا مهلة كلية", () => {
  it("الخطوة معلّمة resumable، وبالتالي مفيش سباق مهلة عليها", () => {
    const lines = WARM_STEPS.find((s) => s.resumable);
    expect(lines?.label).toBe("أصناف فواتير آخر سنة");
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
