import { describe, expect, it } from "vitest";
import { isDefiniteRejection, SaveWaitError, withSaveDeadline } from "./save-errors";

describe("a save that gets no answer", () => {
  it("gives up after the deadline with SaveWaitError", async () => {
    await expect(withSaveDeadline(new Promise(() => undefined), 20)).rejects.toBeInstanceOf(SaveWaitError);
  });
  it("passes the answer through when it comes in time", async () => {
    await expect(withSaveDeadline(Promise.resolve(5), 50)).resolves.toBe(5);
  });
  it("keeps a rejection of the request itself", async () => {
    await expect(withSaveDeadline(Promise.reject(new Error("x")), 50)).rejects.toThrow("x");
  });
  it("only a rule of the database is a definite rejection", () => {
    expect(isDefiniteRejection({ code: "P0001" })).toBe(true);
    expect(isDefiniteRejection({ code: "23502" })).toBe(true);
    expect(isDefiniteRejection({ code: "42501" })).toBe(true);
    expect(isDefiniteRejection({ code: "57014" })).toBe(false);
    expect(isDefiniteRejection({ code: "PGRST301" })).toBe(false);
    expect(isDefiniteRejection(new TypeError("Failed to fetch"))).toBe(false);
    expect(isDefiniteRejection(new SaveWaitError())).toBe(false);
    expect(isDefiniteRejection(null)).toBe(false);
  });
});
