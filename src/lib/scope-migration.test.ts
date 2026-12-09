import { beforeEach, describe, expect, it } from "vitest";
import { enqueueInvoice, readQueue } from "./offline-queue";
import { forgetScope } from "./scope";

const inv = { invoice_type: "cash_sale", party_id: null, party_name: "", subtotal: 10, discount: 0, total: 10, paid_amount: 10, notes: null } as never;

function chooseCompany(id: string) {
  forgetScope();
  localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: id, branch_id: null }));
}

describe("queue written before companies existed", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetScope();
  });

  const legacy = () => {
    // The shape the old version wrote, produced by the real function while no company is known.
    const e = enqueueInvoice("u1", inv, [], 1000);
    const raw = localStorage.getItem("oqueue-v2:u1:none") as string;
    localStorage.removeItem("oqueue-v2:u1:none");
    localStorage.setItem("oqueue-v1:u1", raw);
    return e;
  };

  it("is still there, and still sent, once the company is known", () => {
    const e = legacy();
    expect(readQueue("u1")).toHaveLength(0); // company unknown: nothing moved, nothing lost
    expect(localStorage.getItem("oqueue-v1:u1")).not.toBeNull();
    chooseCompany("c1");
    expect(readQueue("u1").map((q) => q.localId)).toEqual([e.localId]);
    expect(localStorage.getItem("oqueue-v1:u1")).toBeNull();
  });

  it("goes to one company only, never a second one", () => {
    legacy();
    chooseCompany("c1");
    expect(readQueue("u1")).toHaveLength(1);
    chooseCompany("c2");
    expect(readQueue("u1")).toHaveLength(0);
    chooseCompany("c1");
    expect(readQueue("u1")).toHaveLength(1);
  });

  it("does not duplicate an entry that is already under the company key", () => {
    const e = legacy();
    chooseCompany("c1");
    enqueueInvoice("u1", inv, [], 2000);
    localStorage.setItem("oqueue-v1:u1", JSON.stringify([{ ...e }]));
    const ids = readQueue("u1").map((q) => q.localId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(e.localId);
  });
});
