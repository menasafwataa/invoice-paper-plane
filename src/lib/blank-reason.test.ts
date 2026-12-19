import { describe, expect, it } from "vitest";
import { NeedsConnectionError, blankReason, errorDetail, isThenable } from "@/lib/offline-errors";

/**
 * An online person must never be told their network is gone because one list ran slow. That
 * sentence sent Mena to check a connection that was fine while a sale screen sat blank.
 */
describe("blankReason", () => {
  it("says offline only for a screen that really needs the connection", () => {
    expect(blankReason(new NeedsConnectionError(), false)).toBe("offline");
    expect(blankReason(new Error("Failed to fetch"), false)).toBe("offline");
  });

  it("never lets a code bug wear the connection words, offline or not", () => {
    // This is how a crash was reported as a network problem and cost an evening of chasing signal.
    expect(blankReason(new TypeError("Cannot read properties of undefined"), false)).toBe("other");
    expect(blankReason(new Error("boom"), false)).toBe("other");
    expect(blankReason({ code: "P0001", message: "invoice needs at least one item" }, false)).toBe(
      "other",
    );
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

  /**
   * «connection lost» is the most common drop there is, and it was the one message this function
   * did not know: the words list had no `connection` and no `lost`, and the `!err.code` guard read
   * `AbortError`'s legacy `code = 20` as a PostgREST refusal. So a real drop was reported as a code
   * failure — «حدث خطأ. حاول مرة أخرى أو ارجع للرئيسية» — even with the phone plainly offline.
   */
  it("knows a lost connection, online and offline", () => {
    const lost = new DOMException("connection lost", "AbortError");
    expect(blankReason(lost, true)).toBe("not-on-device");
    expect(blankReason(lost, false)).toBe("offline");
    expect(blankReason(new DOMException("The network connection was lost.", "AbortError"), false)).toBe(
      "offline",
    );
    expect(blankReason(new Error("connection lost"), true)).toBe("not-on-device");
    expect(blankReason(new Error("connection lost"), false)).toBe("offline");
    expect(blankReason(new Error("socket reset by peer"), false)).toBe("offline");
  });
});

describe("errorDetail", () => {
  it("names the error and its code, in one short line", () => {
    expect(errorDetail({ message: "permission denied", code: "42501" })).toBe(
      "permission denied (42501)",
    );
  });
  it("keeps a thrown string readable", () =>
    expect(errorDetail("load failed")).toBe("load failed"));
  it("never comes back blank: an error with no message says so", () => {
    expect(errorDetail(new Error())).toBe("خطأ بدون رسالة");
    expect(errorDetail(null)).toBe("خطأ بدون رسالة");
    expect(errorDetail("")).toBe("خطأ بدون رسالة");
  });
  it("keeps the constructor name when there is no message", () => {
    expect(errorDetail(new TypeError())).toBe("TypeError");
  });
  it("stays short enough for a phone", () => {
    expect(errorDetail({ message: "x".repeat(400) }).length).toBeLessThanOrEqual(241);
  });
});

describe("a suspension is not a failure", () => {
  it("recognises the promise React throws to suspend", () => {
    expect(isThenable(Promise.resolve())).toBe(true);
    expect(blankReason(Promise.resolve(), true)).toBe("loading");
  });
  it("never treats a real error as loading", () => {
    expect(isThenable(new Error("boom"))).toBe(false);
    expect(blankReason(new Error("boom"), true)).toBe("other");
    expect(blankReason(new NeedsConnectionError(), true)).toBe("not-on-device");
    expect(blankReason(new Error("x"), false)).toBe("other");
  });
});
