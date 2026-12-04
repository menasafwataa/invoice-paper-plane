import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { OFFLINE_KEYS } from "./offline-cache";
import { WARM_STEPS, markWarmed, needsWarmUp, startWarmUp, warmStateSnapshot } from "./warmup";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("filling the device", () => {
  beforeEach(() => localStorage.clear());

  it("asks once per account, not once per start", () => {
    expect(needsWarmUp("u-1")).toBe(true);
    markWarmed("u-1");
    expect(needsWarmUp("u-1")).toBe(false);
    expect(needsWarmUp("u-2")).toBe(true);
  });

  it("only walks keys the mirror knows how to keep", () => {
    for (const step of WARM_STEPS) expect(OFFLINE_KEYS).toContain(step.key);
  });

  it("walks every step, keeps going after one fails, and marks the device filled", async () => {
    const seen: string[] = [];
    const qc = {
      ensureQueryData: async (opts: { queryKey: unknown[] }) => {
        const key = String(opts.queryKey[0]);
        seen.push(key);
        if (key === "products") throw new Error("refused");
        return [];
      },
    } as unknown as QueryClient;

    await startWarmUp(qc, "u-1");

    expect(seen).toHaveLength(WARM_STEPS.length);
    expect(needsWarmUp("u-1")).toBe(false);
    expect(warmStateSnapshot()).toMatchObject({
      running: false,
      done: WARM_STEPS.length,
      failed: 1,
    });
  });
});
