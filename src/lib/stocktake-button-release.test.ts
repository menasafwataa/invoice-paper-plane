import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";
import { withDeadline } from "./offline-errors";

const SRC = stripComments(readFileSync("src/routes/_authenticated/inventory.tsx", "utf8"));

describe("زرار اعتماد الجرد بيرجع مهما حصل", () => {
  it("كل await جوّه مسار الحفظ وراه سقف زمني", () => {
    expect(SRC).toContain("await writeOrQueueAll(batch)");
    expect(SRC).toMatch(/withDeadline\(\s*rememberLocalProductQtys/);
    expect(SRC).toMatch(/withDeadline\(readSavedEntryNamed/);
    expect(SRC).toMatch(/withDeadline\(settleStocktake/);
  });

  it("finally بيرجّع الزرار", () => {
    expect(SRC).toContain("} finally {");
    expect(SRC).toContain("setSaving(false);");
  });

  it("وسقف فعلي: وعد ما بيرجعش بيتفك في ميعاده", async () => {
    const started = Date.now();
    const stuck = new Promise<never>(() => undefined);
    const out = await withDeadline(stuck, 120).catch(() => "threw");
    expect(out).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
