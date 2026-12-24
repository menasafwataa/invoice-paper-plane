import { describe, expect, it } from "vitest";
import { isUntouchedPrice, repriceUntouchedLines } from "./invoice-reprice";

type Row = {
  product_id: string | null;
  product_name?: string;
  qty: number;
  price: number;
  discount?: number | null;
  total: number;
};

const line = (over: Partial<Row> = {}): Row => ({
  product_id: "p1",
  qty: 2,
  price: 0,
  total: 0,
  ...over,
});

const defaults = () => 10;
const next = () => 12;

describe("isUntouchedPrice", () => {
  it("treats a zero price as nobody's choice", () => {
    expect(isUntouchedPrice(0, 10)).toBe(true);
    expect(isUntouchedPrice(NaN, 10)).toBe(true);
  });

  it("treats the item's own default as nobody's choice", () => {
    expect(isUntouchedPrice(10, 10)).toBe(true);
    expect(isUntouchedPrice(10.004, 10)).toBe(true);
  });

  it("treats any other price as a decision", () => {
    expect(isUntouchedPrice(9, 10)).toBe(false);
    expect(isUntouchedPrice(15, 10)).toBe(false);
  });
});

describe("repriceUntouchedLines", () => {
  it("prices a line that arrived at zero, as a converted order does", () => {
    const out = repriceUntouchedLines([line()], next, defaults);
    expect(out[0]!.price).toBe(12);
    expect(out[0]!.total).toBe(24);
  });

  it("prices a line still sitting on the item's default", () => {
    const out = repriceUntouchedLines([line({ price: 10, total: 20 })], next, defaults);
    expect(out[0]!.price).toBe(12);
    expect(out[0]!.total).toBe(24);
  });

  it("never touches a price somebody chose", () => {
    const items = [line({ price: 9, total: 18 })];
    expect(repriceUntouchedLines(items, next, defaults)).toBe(items);
  });

  it("never touches a line the caller marks as chosen", () => {
    const items = [line()];
    expect(repriceUntouchedLines(items, next, defaults, () => true)).toBe(items);
  });

  it("leaves a line with no catalog item alone", () => {
    const items = [line({ product_id: null })];
    expect(repriceUntouchedLines(items, next, defaults)).toBe(items);
  });

  it("returns the same array when nothing moves, so an effect cannot loop", () => {
    const items = [line({ price: 12, total: 24 })];
    expect(repriceUntouchedLines(items, next, defaults)).toBe(items);
  });

  it("returns the same array when there is no price to apply", () => {
    const items = [line()];
    expect(repriceUntouchedLines(items, () => 0, defaults)).toBe(items);
  });

  it("keeps a line's discount when it re-prices", () => {
    const out = repriceUntouchedLines([line({ qty: 2, discount: 10 })], next, defaults);
    expect(out[0]!.price).toBe(12);
    expect(out[0]!.total).toBe(21.6);
  });

  it("prices only the lines that need it", () => {
    const items = [line(), line({ product_id: "p2", price: 9, total: 18 })];
    const out = repriceUntouchedLines(items, next, defaults);
    expect(out[0]!.price).toBe(12);
    expect(out[1]!.price).toBe(9);
  });
});

describe("سعر المورد القديم مش سعر اختاره هو", () => {
  const row = (price: number) => ({ product_id: "p1", product_name: "صنف", qty: 1, price, discount: 0, total: price });
  it("السطر اللي لسه على سعر المورد القديم بيتحسب بسعر المورد الجديد", () => {
    const out = repriceUntouchedLines([row(120)], () => 150, () => 100, undefined, () => 120);
    expect(out[0]!.price).toBe(150);
    expect(out[0]!.total).toBe(150);
  });
  it("والسعر اللي كتبه بإيده ما بيتغيّرش", () => {
    const out = repriceUntouchedLines([row(133)], () => 150, () => 100, undefined, () => 120);
    expect(out[0]!.price).toBe(133);
  });
  it("ومن غير السعر القديم، السطر مش بيتلمس زي الأول", () => {
    const out = repriceUntouchedLines([row(120)], () => 150, () => 100);
    expect(out[0]!.price).toBe(120);
  });
});
