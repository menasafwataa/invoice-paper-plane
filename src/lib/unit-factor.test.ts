import { describe, expect, it } from "vitest";
import { unitFactorFor, unitText } from "@/lib/types";
import type { Product } from "@/lib/types";

const carton: Product = {
  id: "p1",
  name: "صنف",
  unit: "علبة",
  unit2_name: "كرتونة",
  unit2_factor: 20,
} as Product;

/**
 * Stored order lines are data, not types: a line written by an older form can carry a number, an
 * object or nothing where a unit name belongs. The order-to-invoice screen builds its draft during
 * the first render, so anything that throws here takes the screen down.
 */
describe("unitText", () => {
  it("trims a string", () => expect(unitText(" كرتونة ")).toBe("كرتونة"));
  it("reads a number as its own text", () => expect(unitText(20)).toBe("20"));
  it("says nothing for null, undefined, objects and NaN", () => {
    expect(unitText(null)).toBe("");
    expect(unitText(undefined)).toBe("");
    expect(unitText({ name: "كرتونة" })).toBe("");
    expect(unitText(Number.NaN)).toBe("");
  });
});

describe("unitFactorFor on stored data", () => {
  it("matches the second unit", () => expect(unitFactorFor(carton, "كرتونة")).toBe(20));
  it("is 1 for the base unit", () => expect(unitFactorFor(carton, "علبة")).toBe(1));
  it("never throws when the line's unit is a number", () =>
    expect(unitFactorFor(carton, 20)).toBe(1));
  it("never throws when the line's unit is an object", () =>
    expect(unitFactorFor(carton, {})).toBe(1));
  it("never throws when the line's unit is missing", () => {
    expect(unitFactorFor(carton, null)).toBe(1);
    expect(unitFactorFor(carton, undefined)).toBe(1);
  });
  it("never throws when the product's own unit name is not a string", () => {
    const odd = { ...carton, unit2_name: 20 } as unknown as Product;
    expect(unitFactorFor(odd, "كرتونة")).toBe(1);
  });
});
