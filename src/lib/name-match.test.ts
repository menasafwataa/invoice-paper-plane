import { describe, expect, it } from "vitest";
import { duplicateNameKeys, nameKey, uniqueByName } from "./name-match";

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

describe("duplicateNameKeys", () => {
  it("marks names that read the same, even when the letters differ", () => {
    const dup = duplicateNameKeys([{ name: "وراك اطياب" }, { name: "وراك أطياب" }, { name: "بسطرمة" }]);
    expect(dup.has(nameKey("وراك اطياب"))).toBe(true);
    expect(dup.has(nameKey("بسطرمة"))).toBe(false);
  });

  it("says nothing when every name is different", () => {
    expect(duplicateNameKeys([{ name: "أ" }, { name: "ب" }]).size).toBe(0);
  });
});
