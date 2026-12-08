import { describe, expect, it } from "vitest";
import { nameTaken, normName } from "./name-check";

describe("a duplicate name is caught on the device", () => {
  const rows = [{ id: "1", name: "أحمد  علي" }, { id: "2", name: "Cola" }];
  it("ignores spaces and case", () => {
    expect(normName("  Cola ")).toBe("cola");
    expect(nameTaken(rows, "أحمد علي")).toBe(true);
    expect(nameTaken(rows, "COLA")).toBe(true);
  });
  it("lets a row keep its own name when it is edited", () => {
    expect(nameTaken(rows, "Cola", "2")).toBe(false);
  });
  it("a new name and an empty name are not duplicates", () => {
    expect(nameTaken(rows, "Pepsi")).toBe(false);
    expect(nameTaken(rows, "  ")).toBe(false);
  });
});
