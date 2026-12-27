import { QueryClient } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الشريط كان بيقف على «29 من 29» للأبد (مينا، 16 ديسمبر).
 *
 * بعد آخر خطوة، startWarmUp كان بيستنى flushOfflineCache قبل ما يطفي الشريط
 * (warmup.ts:588 ← :596). والحفظ ده بيكتب نسخة الجهاز كلها في معاملة IndexedDB واحدة — عشرات
 * الميجا على حساب مينا — ومفيش عليه أي مهلة. فالشريط بيفضل شغال، وmarkWarmed ما بيتكتبش،
 * والبرنامج بيفضل فاكر إنه محتاج تنزيل.
 */
const hang = { on: true };
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    isNotLoaded: () => false,
    setDownloadMode: () => {},
    setWalkClient: () => {},
    downloadModeOn: () => false,
    servedCopiesSnapshot: () => [],
    flushOfflineCache: () =>
      hang.on ? new Promise<void>(() => {}) : Promise.resolve(),
  };
  return {
    ...__m,
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { success: () => {} }) }));

import { startWarmUp, warmStateSnapshot, type WarmStep } from "./warmup";

const step = (key: string, ensure: WarmStep["ensure"]): WarmStep => ({ key: key as WarmStep["key"], label: key, ensure });

beforeEach(() => {
  localStorage.clear();
  hang.on = true;
});

describe("آخر التنزيل ما بيعلّقش الشاشة", () => {
  it("الشريط بيتقفل بمجرد ما الخطوات تخلص، حتى لو الحفظ على القرص لسه شغال", async () => {
    const qc = new QueryClient();
    const run = startWarmUp(qc, "u1", { steps: [step("settings", async () => ({ ok: true }))] });
    // فرصة للخطوة تخلص: من غير مهلة، الشريط لازم يبقى مقفول.
    await new Promise((r) => setTimeout(r, 60));
    const state = warmStateSnapshot();
    expect(state.done).toBe(1);
    expect(state.running).toBe(false);
    expect(state.label).toBe("");
    void run;
  });

  it("ولما التنزيل يخلص، العلامة بتتكتب عشان ما يعيدش التنزيل كل مرة", async () => {
    hang.on = false;
    const qc = new QueryClient();
    await startWarmUp(qc, "u1", { steps: [step("settings", async () => ({ ok: true }))] });
    expect(warmStateSnapshot().running).toBe(false);
    expect(Object.keys(localStorage).some((k) => k.startsWith("mandoob-warm:v2"))).toBe(true);
  });

  it("والحفظ مش مستنَّى في نص الدالة", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
    const tail = src.slice(src.indexOf("setDownloadMode(false);"));
    // الشريط بيتقفل قبل الحفظ، والحفظ مش بيتستنى بـawait.
    const closeAt = tail.indexOf("setState({ ...state, running: false");
    const flushAt = tail.indexOf("void flushOfflineCache(");
    expect(closeAt).toBeGreaterThan(-1);
    expect(flushAt).toBeGreaterThan(closeAt);
    expect(tail).not.toMatch(/await flushOfflineCache/);
  });
});
