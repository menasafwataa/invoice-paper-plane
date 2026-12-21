// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { setLocalOnly } from "./local-only";
import { purgeLegacyQueue } from "./queue-purge";
import { readWrites } from "./write-queue";

const UID = "u-purge";
const KEY = `owrites-v1:${UID}`;

const count = (id: string, qty: number, extra: Record<string, unknown> = {}) => ({
  op: "stock_count",
  args: { id, qty, base: qty, warehouseId: null },
  qid: `W-${id}`,
  clientId: `c-${id}`,
  createdAt: 1,
  attempts: 0,
  ...extra,
});

const write = (rows: unknown[]) => localStorage.setItem(KEY, JSON.stringify(rows));

beforeEach(() => {
  localStorage.clear();
  setLocalOnly(true);
});

describe("تنضيف الطابور ما يمسحش جرد صح", () => {
  it("جرد لسه ما اتبعتش يفضل في الطابور", async () => {
    write([count("p1", 0)]);
    const report = await purgeLegacyQueue(UID);
    expect(report.stockCounts).toEqual([]);
    expect(readWrites(UID).map((w) => w.qid)).toEqual(["W-p1"]);
  });

  it("جرد مرفوض لسبب تاني يفضل كمان", async () => {
    write([count("p2", 0, { refused: "not allowed", attempts: 3 })]);
    await purgeLegacyQueue(UID);
    expect(readWrites(UID).map((w) => w.qid)).toEqual(["W-p2"]);
  });

  it("جرد فشل لأن الصنف مش موجود يتشال", async () => {
    write([count("p3", 0, { refused: "product not found", attempts: 2 })]);
    const report = await purgeLegacyQueue(UID);
    expect(report.stockCounts).toEqual(["W-p3"]);
    expect(readWrites(UID)).toEqual([]);
  });

  it("الصفوف التانية في الطابور ما بتتأثرش", async () => {
    write([count("p4", 0), { op: "party", args: { kind: "customers", id: "x", payload: {} }, qid: "W-x", clientId: "c-x", createdAt: 1, attempts: 0 }]);
    await purgeLegacyQueue(UID);
    expect(readWrites(UID).map((w) => w.qid).sort()).toEqual(["W-p4", "W-x"]);
  });
});
