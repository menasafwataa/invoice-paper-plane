import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { applyQueuedPaymentWrites } from "./pending";
import type { QueuedWrite } from "./write-queue";
import type { Payment } from "./types";

/**
 * The statement a man opens right after taking a receipt, with a row that is not all there.
 *
 * A queue entry half written, or a copy saved by an older build, used to take the whole screen down
 * with a TypeError - on the account of a customer who has just paid, which reads as if the money
 * was lost. A row that is not a row is skipped; the rest of the statement still opens.
 */
describe("a statement with a broken row still opens", () => {
  it("skips a row with nothing in it instead of throwing", () => {
    const payments = [null, undefined, { id: "p1" }, { id: "p2", party_id: "c1", party_type: "customer", amount: 100, direction: "in", method: "نقدي", created_at: "2026-12-11T10:00:00.000Z" }] as unknown as Payment[];
    const rows = statementRows("c1", 0, [], payments, "customer", []);
    expect(rows).toHaveLength(1);
    expect(rows.at(-1)!.balance).toBe(-100);
  });

  it("opens with nothing saved at all", () => {
    const rows = statementRows("c1", 250, undefined as never, undefined as never, "customer", undefined as never);
    expect(rows.at(-1)!.balance).toBe(250);
  });

  it("ignores a queue entry that carries no voucher", () => {
    const broken = [{ op: "payment", qid: "W1", clientId: "x", createdAt: Date.now(), attempts: 0, args: {} }] as unknown as QueuedWrite[];
    const payments = applyQueuedPaymentWrites([], broken);
    expect(statementRows("c1", 0, [], payments, "customer", [])).toEqual([]);
  });
});
