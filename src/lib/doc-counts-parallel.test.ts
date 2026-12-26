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
  it("بيعدّ من نفس مصدر القايمة (مش من السيرفر)", async () => {
    /**
     * **مصدر واحد** (٢٥ ديسمبر ٢٠٢٦): العدّاد بقى بيعدّ `invoicesForScreen` — نفس اللي القايمة
     * بتقرا منه — مش `readAll` لوحده. الاختبار كان بيثبت `readAll` كأساس، والمنتج اتغيّر بقرار
     * مينا إن رقم واحد يطلع من دالة واحدة. الاختبار بقى يثبت القاعدة الجديدة: العدّاد = طول القايمة.
     */
    const { docCountsQuery, invoicesForScreen } = await import("./data");
    const out = await (docCountsQuery().queryFn as (ctx: unknown) => Promise<{ invoices: number; payments: number }>)({});
    const list = await invoicesForScreen("").catch(() => []);
    expect(out.invoices).toBe(list.length);
    expect(out.payments).toBe(1);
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
