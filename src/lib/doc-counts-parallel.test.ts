import { describe, expect, it, vi } from "vitest";

/**
 * **عدّاد المستندات من الجهاز، مش من السيرفر** (٢٥ ديسمبر ٢٠٢٦، vc282).
 *
 * كان بيعدّ من السيرفر في وضع `sync` بمهلة ١٥ ثانية (`FIGURE_WAIT_MS`)، فأي شاشة بتستنى العدّاد
 * كانت تقف ١٥ ثانية على شاشة بيضا. دلوقتي بيعدّ من الجهاز (`readAll`، والطابور داخل)، صفر شبكة.
 */
vi.mock("./read-all", () => ({
  readAll: vi.fn(async (key: string) =>
    key === "invoices" ? [{ id: "a" }, { id: "b" }, { id: "c" }] : [{ id: "p1" }],
  ),
}));

describe("عدّاد المستندات", () => {
  it("بيعدّ اللي على الجهاز ويرجّع الأرقام صح", async () => {
    const { docCountsQuery } = await import("./data");
    const q = docCountsQuery();
    const out = await (q.queryFn as (ctx: unknown) => Promise<{ invoices: number; payments: number }>)({});
    expect(out).toEqual({ invoices: 3, payments: 1 });
  });

  it("مفيش أي نداء سيرفر في تعريف الاستعلام", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/data.ts", "utf8");
    const at = src.indexOf("export const docCountsQuery =");
    const body = src.slice(at, src.indexOf("\nexport ", at + 10));
    expect(body).not.toContain("supabase");
    expect(body).toContain('readAll("invoices")');
  });
});
