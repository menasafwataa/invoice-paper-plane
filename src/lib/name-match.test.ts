import { describe, expect, it } from "vitest";
import { nameKey, uniqueByName } from "./name-match";

describe("name matching", () => {
  it("ة/ه, ي/ى and alef forms read as the same name", () => {
    expect(nameKey("بامية بسمة")).toBe(nameKey("باميه بسمه"));
    expect(nameKey("  أحمد   على ")).toBe(nameKey("احمد علي"));
    expect(nameKey("Basma Okra")).toBe(nameKey("basma  okra"));
  });
  it("different names stay different", () => {
    expect(nameKey("بامية")).not.toBe(nameKey("بازلاء"));
  });
  it("returns the item only when exactly one matches", () => {
    const items = [{ name: "باميه بسمه", id: 1 }, { name: "ملوخية", id: 2 }];
    expect(uniqueByName(items, "بامية بسمة")?.id).toBe(1);
    expect(uniqueByName([...items, { name: "بامية بسمة", id: 3 }], "بامية بسمة")).toBeUndefined();
    expect(uniqueByName(items, "")).toBeUndefined();
  });
});
