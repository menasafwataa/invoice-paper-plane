import { describe, expect, it } from "vitest";
import { NeedsConnectionError, blankReason } from "@/lib/offline-errors";

/**
 * An online person must never be told their network is gone because one list ran slow. That
 * sentence sent Mena to check a connection that was fine while a sale screen sat blank.
 */
describe("blankReason", () => {
  it("says offline only when the browser is offline", () => {
    expect(blankReason(new Error("anything"), false)).toBe("offline");
    expect(blankReason(new NeedsConnectionError(), false)).toBe("offline");
  });

  it("calls a deadline abort what it is: the figures are not on the device yet", () => {
    expect(blankReason(new NeedsConnectionError(), true)).toBe("not-on-device");
    expect(blankReason(new Error("The operation was aborted"), true)).toBe("not-on-device");
    expect(blankReason(new Error("Failed to fetch"), true)).toBe("not-on-device");
  });

  it("leaves a real server answer as a plain failure", () => {
    expect(blankReason({ code: "23505", message: "duplicate key" }, true)).toBe("other");
    expect(blankReason(new Error("Cannot read properties of undefined"), true)).toBe("other");
  });
});
