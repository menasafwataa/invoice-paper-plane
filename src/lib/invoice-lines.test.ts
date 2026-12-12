import { describe, expect, it } from "vitest";
import { mergeAddedLine } from "./invoice-lines";

type Row = {
  product_id: string | null;
  product_name: string;
  qty: number;
  price: number;
  discount?: number | null;
  total?: number;
  unit?: string;
};

const row = (over: Partial<Row> = {}): Row => ({
  product_id: "p1",
  product_name: "شاي",
  qty: 1,
  price: 10,
  total: 10,
  ...over,
});

describe("mergeAddedLine", () => {
  it("adds a line to an empty draft", () => {
    const out = mergeAddedLine<Row>([], row());
    expect(out).toHaveLength(1);
    expect(out[0]!.qty).toBe(1);
    expect(out[0]!.price).toBe(10);
  });

  it("keeps two different products as two rows", () => {
    const out = mergeAddedLine<Row>([row()], row({ product_id: "p2", product_name: "قهوة" }));
    expect(out.map((r) => r.product_id)).toEqual(["p1", "p2"]);
  });

  it("adds the quantity to the line already on the invoice", () => {
    const out = mergeAddedLine<Row>([row({ qty: 2, total: 20 })], row({ qty: 1 }));
    expect(out).toHaveLength(1);
    expect(out[0]!.qty).toBe(3);
    expect(out[0]!.total).toBe(30);
  });

  it("keeps the price the line already carries when the same product comes again", () => {
    const out = mergeAddedLine<Row>([row({ qty: 1, price: 12, total: 12 })], row({ qty: 1, price: 15 }));
    expect(out[0]!.price).toBe(12);
    expect(out[0]!.total).toBe(24);
  });

  it("keeps a line's discount when its quantity grows", () => {
    const out = mergeAddedLine<Row>([row({ qty: 1, price: 100, discount: 10, total: 90 })], row({ qty: 1 }));
    expect(out[0]!.qty).toBe(2);
    expect(out[0]!.total).toBe(180);
  });

  it("merges a free-text line by name, ignoring case and spacing", () => {
    const out = mergeAddedLine<Row>(
      [row({ product_id: null, product_name: " صنف جديد " })],
      row({ product_id: null, product_name: "صنف جديد" }),
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.qty).toBe(2);
  });

  it("does not merge a free-text line into a catalog product of the same name", () => {
    const out = mergeAddedLine<Row>([row()], row({ product_id: null }));
    expect(out).toHaveLength(2);
  });

  it("rounds the added quantity to two decimals", () => {
    const out = mergeAddedLine<Row>([row({ qty: 0.1, price: 10, total: 1 })], row({ qty: 0.2 }));
    expect(out[0]!.qty).toBe(0.3);
  });

  it("leaves the draft it was given untouched", () => {
    const items = [row({ qty: 1 })];
    mergeAddedLine<Row>(items, row({ qty: 5 }));
    expect(items[0]!.qty).toBe(1);
  });
});

// مرتجع: «اضف» على صنف موجود بيضيف على سطره، بس ما يعدّيش الكمية اللي اتباعت أصلًا.
describe("mergeAddedLine على مرتجع", () => {
  it("لا يعدّي الكمية المرتجعة عن أصل الفاتورة", () => {
    const out = mergeAddedLine<Row>([row({ qty: 5, price: 200, total: 1000 })], row({ qty: 1 }), 5);
    expect(out).toHaveLength(1);
    expect(out[0]!.qty).toBe(5);
    expect(out[0]!.total).toBe(1000);
  });

  it("يسمح بالزيادة لحد السقف بالظبط", () => {
    const out = mergeAddedLine<Row>([row({ qty: 2, price: 200, total: 400 })], row({ qty: 3 }), 5);
    expect(out[0]!.qty).toBe(5);
    expect(out[0]!.total).toBe(1000);
  });

  it("بيسقّف السطر الجديد كمان لو الصنف مش موجود", () => {
    const out = mergeAddedLine<Row>([], row({ qty: 9, price: 200, total: 1800 }), 4);
    expect(out).toHaveLength(1);
    expect(out[0]!.qty).toBe(4);
    expect(out[0]!.total).toBe(800);
  });

  it("من غير سقف بيفضل زي الأول (فاتورة عادية)", () => {
    const out = mergeAddedLine<Row>([row({ qty: 5 })], row({ qty: 1 }));
    expect(out[0]!.qty).toBe(6);
  });
});
