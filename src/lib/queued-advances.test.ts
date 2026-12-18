/**
 * حركة العهدة المحفوظة أوفلاين لازم تبان فورًا (P74).
 * اللي قاسه التشغيل: الحفظ بيقول «اتحفظ على الجهاز وبيتبعت لوحده»، والطابور فيه
 * `{op:"advance", args:{amount:300}}`، والشاشة ما فيها الحركة ولا الرقم.
 */
import { describe, expect, it } from "vitest";
import { advanceBalances, advancesWithQueued } from "./queued-advances";
import type { Advance } from "./types";
import type { QueuedWrite } from "./write-queue";

const adv = (o: Partial<Advance>): Advance => ({
  id: o.id ?? "a1",
  member_id: o.member_id ?? "u1",
  kind: o.kind ?? "give",
  amount: o.amount ?? 500,
  note: o.note ?? null,
  created_at: o.created_at ?? "2026-11-14T04:00:00.000Z",
});

const write = (o: { qid?: string; createdAt?: number; args?: Record<string, unknown> }): QueuedWrite => {
  const args: Record<string, unknown> = { member_id: "u1", kind: "give", amount: 300, note: null };
  Object.assign(args, o.args ?? {});
  return { op: "advance", qid: o.qid ?? "W1", createdAt: o.createdAt ?? 1797564891956, args } as unknown as QueuedWrite;
};

describe("حركة العهدة من الطابور", () => {
  it("الحركة اللي في الطابور بتظهر قبل اللي على السيرفر", () => {
    const rows = advancesWithQueued([adv({ id: "a1" })], [write({})]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "queued-W1", member_id: "u1", kind: "give", amount: 300, queued: true });
    expect(rows[1]).toMatchObject({ id: "a1" });
  });

  it("الطابور داخل في الرصيد فورًا", () => {
    const rows = advancesWithQueued([adv({ amount: 500 })], [write({ args: { amount: 300 } })]);
    expect(advanceBalances(rows).get("u1")).toBe(800);
  });

  it("تسوية في الطابور بتنقص الرصيد", () => {
    const rows = advancesWithQueued([adv({ amount: 500 })], [write({ args: { kind: "settle", amount: 200 } })]);
    expect(advanceBalances(rows).get("u1")).toBe(300);
  });

  it("حركة بلا مبلغ أو بلا مندوب ما بتتحسبش", () => {
    const rows = advancesWithQueued([adv({})], [write({ args: { amount: 0 } }), write({ qid: "W2", args: { member_id: "" } })]);
    expect(rows).toHaveLength(1);
    expect(advanceBalances(rows).get("u1")).toBe(500);
  });

  it("بلا طابور: زي الأول بالحرف", () => {
    expect(advancesWithQueued([adv({})], [])).toHaveLength(1);
  });

  it("كتابة من نوع تاني ما بتتخانش كعهدة", () => {
    const other = { op: "expense", qid: "W9", createdAt: 1, args: { amount: 50 } } as unknown as QueuedWrite;
    expect(advancesWithQueued([], [other])).toHaveLength(0);
  });
});
