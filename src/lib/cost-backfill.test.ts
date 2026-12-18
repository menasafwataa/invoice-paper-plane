import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The background sweep that gives old sale lines the cost they never had. It used to be one request
 * from the product save that timed out and left him with «جرّب تحفظ التكلفة تاني»; these hold the
 * replacement to its promises: rounds until done, no lie when nothing more can be done, and a
 * resume on the next start after a failure.
 */
const answers: Array<{ fixed: number; remaining: number; stuck: number } | Error> = [];

vi.mock("./data", () => ({
  fillMissingLineCostsBatch: vi.fn(async () => {
    const next = answers.shift();
    if (!next) throw new Error("no answer queued");
    if (next instanceof Error) throw next;
    return next;
  }),
}));

vi.mock("./auth-session", () => ({ storedUserId: () => "u1" }));

const toasts: Array<{ kind: "success" | "error"; text: string }> = [];
vi.mock("sonner", () => ({
  toast: {
    success: (text: string) => toasts.push({ kind: "success", text }),
    error: (text: string) => toasts.push({ kind: "error", text }),
  },
}));

import { fillMissingLineCostsBatch } from "./data";
import { costBackfillSnapshot, resetCostBackfill, resumeCostBackfillIfPending, startCostBackfill } from "./cost-backfill";

describe("cost backfill", () => {
  beforeEach(() => {
    answers.length = 0;
    toasts.length = 0;
    localStorage.clear();
    resetCostBackfill();
    vi.mocked(fillMissingLineCostsBatch).mockClear();
  });

  it("runs round after round until nothing is left, and says how much it fixed", async () => {
    answers.push({ fixed: 2000, remaining: 5000, stuck: 0 });
    answers.push({ fixed: 5000, remaining: 0, stuck: 0 });
    await startCostBackfill();
    expect(fillMissingLineCostsBatch).toHaveBeenCalledTimes(2);
    expect(costBackfillSnapshot().status).toBe("done");
    expect(costBackfillSnapshot().fixed).toBe(7000);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.text).toContain("7000");
  });

  it("stops instead of spinning when nothing more can be costed", async () => {
    answers.push({ fixed: 0, remaining: 12, stuck: 12 });
    await startCostBackfill();
    expect(fillMissingLineCostsBatch).toHaveBeenCalledTimes(1);
    expect(costBackfillSnapshot().status).toBe("stuck");
    expect(costBackfillSnapshot().remaining).toBe(12);
    expect(costBackfillSnapshot().stuck).toBe(12);
    // Nothing was fixed, so there is no "fixed N lines" claim, and no error blaming him either.
    expect(toasts).toHaveLength(0);
  });

  it("leaves the work pending when the server cannot answer, and carries on next start", async () => {
    answers.push(new Error("canceling statement due to statement timeout"));
    await startCostBackfill();
    expect(costBackfillSnapshot().status).toBe("pending");
    // What a later start needs is on the device.
    expect(localStorage.getItem("cost-backfill:u1")).toContain("pending");

    answers.push({ fixed: 800, remaining: 0, stuck: 0 });
    resumeCostBackfillIfPending();
    await startCostBackfill();
    expect(costBackfillSnapshot().status).toBe("done");
    expect(toasts.at(-1)?.text).toContain("800");
  });

  it("does not run twice at once", async () => {
    answers.push({ fixed: 10, remaining: 0, stuck: 0 });
    const first = startCostBackfill();
    const second = startCostBackfill();
    await Promise.all([first, second]);
    expect(fillMissingLineCostsBatch).toHaveBeenCalledTimes(1);
  });

  it("picks up a sweep the app closed in the middle of", async () => {
    localStorage.setItem("cost-backfill:u1", JSON.stringify({ status: "running", remaining: 400, stuck: 0 }));
    resetCostBackfill();
    // resetCostBackfill clears the saved state, so put it back the way a killed app leaves it.
    localStorage.setItem("cost-backfill:u1", JSON.stringify({ status: "running", remaining: 400, stuck: 0 }));
    answers.push({ fixed: 400, remaining: 0, stuck: 0 });
    resumeCostBackfillIfPending();
    await startCostBackfill();
    expect(costBackfillSnapshot().status).toBe("done");
  });
});
