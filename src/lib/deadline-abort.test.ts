import { describe, expect, it } from "vitest";
import { withDeadlineAbort } from "./offline-errors";

describe("withDeadlineAbort", () => {
  it("cancels the request when the deadline passes", async () => {
    let aborted = false;
    const r = await withDeadlineAbort(
      (signal) =>
        new Promise<string>((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          setTimeout(() => resolve("late"), 200);
        }),
      20,
    );
    expect(r).toBeNull();
    expect(aborted).toBe(true);
  });
  it("returns the answer and does not abort when it arrives in time", async () => {
    let aborted = false;
    const r = await withDeadlineAbort(async (signal) => {
      signal.addEventListener("abort", () => {
        aborted = true;
      });
      return "ok";
    }, 50);
    expect(r).toBe("ok");
    await new Promise((r2) => setTimeout(r2, 80));
    expect(aborted).toBe(false);
  });
});
