import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { OFFLINE_KEYS } from "./offline-cache";
import { WARM_STEPS, markWarmed, needsWarmUp, startWarmUp, warmStateSnapshot } from "./warmup";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

// The invoice-items step works on the device rather than through the query client, so it is
// stubbed here: this test is about the walk, not about that download.
vi.mock("./data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./data")>();
  return { ...actual, warmLinesMirror: vi.fn(async () => undefined) };
});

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

    expect(seen).toHaveLength(WARM_STEPS.length - 1);
    // One list was lost, so this is not a filled device: the next start must try again instead of
    // remembering a run that left the app empty.
    expect(needsWarmUp("u-1")).toBe(true);
    expect(warmStateSnapshot()).toMatchObject({
      running: false,
      done: WARM_STEPS.length,
      failed: 1,
    });
  });
});
