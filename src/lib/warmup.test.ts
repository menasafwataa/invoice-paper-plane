import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { OFFLINE_KEYS } from "./offline-cache";
import { WARM_STEPS, leftUndone, markWarmed, needsWarmUp, startWarmUp, warmStateSnapshot } from "./warmup";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

// The invoice-items step works on the device rather than through the query client, so it is
// stubbed here: this test is about the walk, not about that download.
vi.mock("./data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./data")>();
  return { ...actual, warmLinesMirror: vi.fn(async () => true) };
});

describe("filling the device", () => {
  beforeEach(() => localStorage.clear());

  it("asks once per account, not once per start", () => {
    expect(needsWarmUp("u-1")).toBe(true);
    markWarmed("u-1");
    expect(needsWarmUp("u-1")).toBe(false);
    expect(needsWarmUp("u-2")).toBe(true);
  });

  it("does not trust a mark written by the version that counted a partial run as filled", () => {
    localStorage.setItem("mandoob-warm:v1:u-1", new Date().toISOString());
    expect(needsWarmUp("u-1")).toBe(true);
  });

  it("a device that has not run yet has nothing left undone, so a new account sees no warning", () => {
    expect(needsWarmUp("new-user")).toBe(true);
    expect(leftUndone("new-user")).toBe(false);
  });

  it("remembers that a finished run left something, and forgets it after a complete run", async () => {
    const qc = { ensureQueryData: async () => { throw new Error("down"); } } as unknown as QueryClient;
    await startWarmUp(qc, "u-9");
    expect(leftUndone("u-9")).toBe(true);
    const ok = { ensureQueryData: async () => [] } as unknown as QueryClient;
    await startWarmUp(ok, "u-9", { force: true });
    expect(leftUndone("u-9")).toBe(false);
  });

  it("only walks keys the mirror knows how to keep", () => {
    for (const step of WARM_STEPS) expect(OFFLINE_KEYS).toContain(step.key);
  });

  it("leaves the heavy downloads for a better connection, and does not call the device filled", async () => {
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "2g" }, configurable: true });
    try {
      const seen: string[] = [];
      const qc = {
        ensureQueryData: async (opts: { queryKey: unknown[] }) => {
          seen.push(String(opts.queryKey[0]));
          return [];
        },
      } as unknown as QueryClient;

      await startWarmUp(qc, "u-1");

      const heavy = WARM_STEPS.filter((s) => s.heavy).length;
      expect(heavy).toBeGreaterThan(0);
      // One heavy step works on the device rather than through the query client, so it never appears.
      expect(seen).toHaveLength(WARM_STEPS.length - 1 - (heavy - 1));
      expect(warmStateSnapshot()).toMatchObject({ running: false, failed: 0, deferred: heavy });
      // A step left for a better connection did not put anything on the phone. Counting that run as
      // finished is how a device sits at the hour of the run with the heavy lists never downloaded
      // and no start that ever tries again: the next start has to walk it again.
      expect(needsWarmUp("u-1")).toBe(true);
    } finally {
      Object.defineProperty(navigator, "connection", { value: undefined, configurable: true });
    }
  });

  it("marks the device filled only when nothing was deferred and nothing failed", async () => {
    const qc = {
      ensureQueryData: async () => [],
    } as unknown as QueryClient;

    await startWarmUp(qc, "u-1");

    expect(warmStateSnapshot()).toMatchObject({ running: false, failed: 0, deferred: 0 });
    expect(needsWarmUp("u-1")).toBe(false);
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
