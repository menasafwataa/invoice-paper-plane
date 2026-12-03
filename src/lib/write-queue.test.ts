import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ fn: string; id?: string | undefined }> = [];
let behaviour: "ok" | "network" | "dup" | "refuse" = "ok";
const act = async (fn: string, a: { id?: string }, clientId?: string) => {
  calls.push({ fn, id: a?.id ?? clientId });
  if (behaviour === "network") throw new Error("Failed to fetch");
  if (behaviour === "dup") throw Object.assign(new Error("duplicate key value violates unique constraint payments_pkey"), { code: "23505" });
  if (behaviour === "refuse") throw Object.assign(new Error("new row violates row-level security"), { code: "42501" });
};
vi.mock("./data", () => ({
  savePayment: (a: { id?: string }) => act("payment", a),
  saveExpense: (a: { id?: string }) => act("expense", a),
  addAdvance: (a: { id?: string }) => act("advance", a),
  saveQuotation: (a: { id?: string }, c?: string) => act("quotation", a, c),
  upsertProduct: (_i: unknown, _p: unknown, c?: string) => act("product", {}, c),
  updatePayment: (id: string) => act("payment_update", { id }),
  deleteRow: (_t: string, id: string) => act("payment_delete", { id }),
  NotAllowedError: class NotAllowedError extends Error {},
  upsertParty: (_k: unknown, _i: unknown, _p: unknown, c?: string) => act("party", {}, c),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));

import { flushWrites, readWrites, writeOrQueue } from "./write-queue";

const pay = { op: "payment" as const, args: { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 50, notes: null } };

describe("write queue", () => {
  beforeEach(() => {
    localStorage.clear();
    calls.length = 0;
    behaviour = "ok";
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  it("saves straight away when online", async () => {
    expect(await writeOrQueue(pay)).toBe("saved");
    expect(readWrites("u1")).toHaveLength(0);
    expect(calls[0]!.id).toBeTruthy();
  });

  it("parks the write when the connection is down and sends it with the same id later", async () => {
    behaviour = "network";
    expect(await writeOrQueue(pay)).toBe("queued");
    const q = readWrites("u1");
    expect(q).toHaveLength(1);
    behaviour = "ok";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
    expect(calls[calls.length - 1]!.id).toBe(q[0]!.clientId);
  });

  it("an answer lost after the server saved it does not make a second row", async () => {
    behaviour = "network";
    await writeOrQueue(pay);
    behaviour = "dup";
    const r = await flushWrites("u1", () => true);
    expect(r.remaining).toBe(0);
    expect(r.sent).toBe(1);
  });

  it("a refusal from the server is thrown, never queued", async () => {
    behaviour = "refuse";
    await expect(writeOrQueue(pay)).rejects.toThrow();
    expect(readWrites("u1")).toHaveLength(0);
  });

  it("a refused queued write stays with its error and does not block the next one", async () => {
    behaviour = "network";
    await writeOrQueue(pay);
    await writeOrQueue({ op: "expense", args: { description: "x", category: "عام", amount: 5 } as never });
    behaviour = "refuse";
    const r = await flushWrites("u1", () => true);
    expect(r.failed).toBe(2);
    expect(readWrites("u1")[0]!.lastError).toBeTruthy();
  });

  it("a voucher edit and delete made offline are sent later against the same row, once each", async () => {
    behaviour = "network";
    expect(await writeOrQueue({ op: "payment_update", args: { id: "p1", patch: { amount: 70 } } })).toBe("queued");
    expect(await writeOrQueue({ op: "payment_delete", args: { id: "p2" } })).toBe("queued");
    behaviour = "ok";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 2, failed: 0, remaining: 0 });
    expect(calls.filter((c) => c.fn === "payment_update" || c.fn === "payment_delete").slice(-2).map((c) => c.id)).toEqual(["p1", "p2"]);
  });
});
