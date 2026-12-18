import { beforeEach, describe, expect, it } from "vitest";
import {
  clearNumberChange,
  markPrinted,
  numberChangeFor,
  readNumberChanges,
  recordNumberChange,
  staleNumberNotice,
  wasPrinted,
} from "./number-changes";

describe("a number replaced after its paper was printed", () => {
  beforeEach(() => localStorage.clear());

  it("remembers which numbers went onto paper, once each", () => {
    expect(wasPrinted("u1", "10640")).toBe(false);
    markPrinted("u1", "10640");
    markPrinted("u1", "10640");
    markPrinted("u1", " 10641 ");
    expect(wasPrinted("u1", "10640")).toBe(true);
    expect(wasPrinted("u1", "10641")).toBe(true);
    expect(wasPrinted("u1", "10642")).toBe(false);
    // Another account on the same device has its own paper.
    expect(wasPrinted("u2", "10640")).toBe(false);
  });

  it("says nothing about a number it has never seen on paper", () => {
    expect(staleNumberNotice("u1", "10644")).toBeNull();
    expect(numberChangeFor("u1", "10644")).toBeNull();
  });

  it("keeps the old and the new number, and stops the notice once the new one is printed", () => {
    markPrinted("u1", "10640");
    recordNumberChange("u1", "10640", "10644", 111);
    expect(numberChangeFor("u1", "10644")).toEqual({ from: "10640", to: "10644", at: 111 });
    // Still not printed with the new number: the invoice must say so.
    expect(staleNumberNotice("u1", "10644")).toEqual({ from: "10640", to: "10644", at: 111 });
    markPrinted("u1", "10644");
    expect(staleNumberNotice("u1", "10644")).toBeNull();
  });

  it("does not invent a change when the number did not actually change", () => {
    markPrinted("u1", "10640");
    recordNumberChange("u1", "10640", "10640");
    recordNumberChange("u1", "", "10644");
    expect(readNumberChanges("u1")).toEqual([]);
  });

  it("keeps one record per new number, and can be cleared", () => {
    recordNumberChange("u1", "10640", "10644", 1);
    recordNumberChange("u1", "10641", "10644", 2);
    expect(readNumberChanges("u1")).toEqual([{ from: "10641", to: "10644", at: 2 }]);
    clearNumberChange("u1", "10644");
    expect(readNumberChanges("u1")).toEqual([]);
  });
});
