import { beforeEach, describe, expect, it } from "vitest";

/**
 * **تعليم مش مسح** (٢٧ ديسمبر ٢٠٢٦): في الوضع المحلي مفيش سيرفر، فدورة الإرسال ما بتبدأش و`attempts`
 * بيفضل صفر للأبد — ٤٠٩ جرد + ٣٥١ حركة من ٢١–٢٤ ديسمبر فضلوا في الطابور والعدّاد بيقول «عالقة».
 * القاعدة: صفوف الجرد والحركة بس بتتعلّم `applied: true` وتفضل مكانها، وأي عملية تانية ما تتلمسش.
 *
 * التست ده بيفشل قبل وجود `settleAppliedStockWrites` (مش موجودة ⇒ الاستيراد بيرمي).
 */
const KEY = "owrites-v1:u1";

const write = (op: string, args: Record<string, unknown>, createdAt: number, extra: Record<string, unknown> = {}) => ({
  op,
  args,
  qid: `q-${createdAt}-${op}`,
  clientId: `c-${createdAt}`,
  createdAt,
  attempts: 0,
  ...extra,
});

const seed = (rows: unknown[]) => localStorage.setItem(KEY, JSON.stringify(rows));
const read = (): Array<Record<string, unknown>> => JSON.parse(localStorage.getItem(KEY) ?? "[]");

beforeEach(() => {
  localStorage.clear();
});

describe("تعليم صفوف الجرد والحركة في الوضع المحلي", () => {
  it("الجرد والحركة بيتعلّموا، ومفيش صف بيتشال، والحاجة التانية ما بتتلمسش", async () => {
    seed([
      write("stock_count", { id: "p1", qty: 7, base: 0 }, 1_797_885_000_000),
      write("stock_count", { id: "p1", qty: 0, base: 1 }, 1_797_800_000_000),
      write("stock_movement", { product_id: "p1", delta: 7, kind: "count" }, 1_797_885_000_000),
      write("stock_movement", { product_id: "p1", delta: -2, kind: "sale" }, 1_797_886_000_000),
      write("payment", { amount: 100 }, 1_797_887_000_000),
    ]);
    const { settleAppliedStockWrites } = await import("./write-queue");
    const settled = settleAppliedStockWrites("u1");

    expect(settled).toBe(3); // جردين + حركة الجرد
    const rows = read();
    expect(rows).toHaveLength(5); // مفيش صف اتشال
    expect(rows.filter((r) => r["applied"] === true)).toHaveLength(3);
    expect(rows.find((r) => r["op"] === "payment")?.["applied"]).toBeUndefined();
    const saleMove = rows.find((r) => r["op"] === "stock_movement" && (r["args"] as { kind?: string }).kind === "sale");
    expect(saleMove?.["applied"]).toBeUndefined();
  });

  it("بينادى تاني: مفيش تعليم جديد (الصفوف متعلّمة خلاص)", async () => {
    seed([write("stock_count", { id: "p1", qty: 3, base: 0 }, 1_797_885_000_000)]);
    const { settleAppliedStockWrites } = await import("./write-queue");
    expect(settleAppliedStockWrites("u1")).toBe(1);
    expect(settleAppliedStockWrites("u1")).toBe(0);
    expect(read()).toHaveLength(1);
  });
});
