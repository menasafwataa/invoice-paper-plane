import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { fn: string; args: Record<string, unknown> };
const calls: Call[] = [];
const upserts: { target: string; seq: number }[] = [];
let failOn: { target: string; seq: number; error: unknown } | null = null;
let finalizeInvoices = 0;
// What commit_legacy_chunk answers with: the server's own count of what it took and what it refused.
let chunkAnswer: { target: string; seq: number; answer: Record<string, unknown> } | null = null;

vi.mock("@/integrations/supabase/client", () => {
  const table = () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { notify_invoice_over: 5000, notify_discount_pct: 3 } }) }) }),
    update: () => ({ eq: async () => ({ error: null }) }),
    upsert: async (rows: { target: string; seq: number }[]) => {
      for (const r of rows) upserts.push({ target: r.target, seq: r.seq });
      return { error: null };
    },
  });
  return {
    supabase: {
      from: table,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        if (fn === "commit_legacy_chunk" && failOn && args["p_target"] === failOn.target && args["p_seq"] === failOn.seq) {
          const error = failOn.error;
          failOn = null;
          return { data: null, error };
        }
        if (fn === "commit_legacy_chunk" && chunkAnswer && args["p_target"] === chunkAnswer.target && args["p_seq"] === chunkAnswer.seq) {
          return { data: chunkAnswer.answer, error: null };
        }
        if (fn === "commit_legacy_finalize") return { data: { company_invoices: finalizeInvoices }, error: null };
        return { data: null, error: null };
      },
    },
  };
});

import { runImport, type RunProgress } from "./run";
import type { ImportPlan } from "./plan";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));

/** 1 product, 1 customer, 900 invoices (3 chunks of 400/400/100), 10 lines, 1 payment. */
function plan(): ImportPlan {
  return {
    stats: { invoices: 900, lines: 10, partiesNew: 1, salesTotal: 100, dateFrom: null, dateTo: null },
    products: rows(1),
    customers: rows(1),
    suppliers: [],
    invoices: rows(900),
    items: rows(10),
    payments: rows(1),
    zeroCustomers: [],
    zeroSuppliers: [],
  } as unknown as ImportPlan;
}

const commits = () => calls.filter((c) => c.fn === "commit_legacy_chunk").map((c) => `${c.args["p_target"]}:${c.args["p_seq"]}`);

describe("runImport commits one staged chunk at a time", () => {
  beforeEach(() => {
    localStorage.clear();
    calls.length = 0;
    upserts.length = 0;
    failOn = null;
    chunkAnswer = null;
    finalizeInvoices = 900;
  });

  it("commits every chunk in the upload order, then finalizes once", async () => {
    const seen: RunProgress[] = [];
    await runImport(plan(), "co-1", "k", (p) => seen.push(p));
    expect(commits()).toEqual(["products:0", "customers:0", "invoices:0", "invoices:1", "invoices:2", "invoice_items:0", "payments:0"]);
    expect(calls.filter((c) => c.fn === "commit_legacy_finalize")).toHaveLength(1);
    // the old single call is gone
    expect(calls.some((c) => c.fn === "commit_legacy_import")).toBe(false);
    const commit = seen.filter((p) => p.stage === "commit");
    expect(commit[0]).toMatchObject({ done: 0, total: 7 });
    expect(commit[commit.length - 1]).toMatchObject({ done: 7, total: 7 });
    expect(localStorage.getItem("k")).toBeNull();
  });

  it("says on the screen which rows the server refused, even when the import as a whole worked", async () => {
    // The server took 399 of a 400-row chunk and said so itself.
    chunkAnswer = { target: "invoices", seq: 1, answer: { found: true, rows: 399, received: 400, skipped: 1 } };
    const out = await runImport(plan(), "co-1", "k", () => {});
    expect(out.skipped).toEqual({ invoices: 1 });
    expect(out.skippedNote).toContain("فواتير: 1");
    // Everything else went in, and the import did not fail: the line is the only place he hears it.
    expect(calls.filter((c) => c.fn === "commit_legacy_finalize")).toHaveLength(1);
  });

  it("says nothing when every row went in", async () => {
    const out = await runImport(plan(), "co-1", "k", () => {});
    expect(out.skipped).toEqual({});
    expect(out.skippedNote).toBeNull();
  });

  it("resumes after a failed chunk without repeating a committed chunk or re-uploading", async () => {
    failOn = { target: "invoices", seq: 1, error: { code: "57014", message: "canceling statement due to statement timeout" } };
    await expect(runImport(plan(), "co-1", "k", () => {})).rejects.toThrow(/تثبيت الاستيراد/);
    expect(commits()).toEqual(["products:0", "customers:0", "invoices:0", "invoices:1"]);
    const uploadsAfterFirst = upserts.length;

    calls.length = 0;
    await runImport(plan(), "co-1", "k", () => {});
    // invoices:0 is not sent again; it carries on from the chunk that failed
    expect(commits()).toEqual(["invoices:1", "invoices:2", "invoice_items:0", "payments:0"]);
    // nothing is uploaded a second time, including the short last chunk of a target
    expect(upserts.length).toBe(uploadsAfterFirst);
  });

  it("says the import is not ready yet when the chunk function does not exist", async () => {
    failOn = { target: "products", seq: 0, error: { code: "PGRST202", message: "Could not find the function public.commit_legacy_chunk" } };
    // اسم الدالة بقى في الكونسول؛ اللي على الشاشة جملة واحدة مفهومة.
    await expect(runImport(plan(), "co-1", "k", () => {})).rejects.toThrow(/كلّم الدعم/);
  });

  it("drops the saved position and says so when the server holds fewer invoices than planned", async () => {
    finalizeInvoices = 10;
    await expect(runImport(plan(), "co-1", "k", () => {})).rejects.toThrow(/السيرفر ما قالش إنه تخطى|اللي السيرفر ما كتبوش/);
    expect(localStorage.getItem("k")).toBeNull();
    // the next try starts from a clean state: every chunk is uploaded again
    const before = upserts.length;
    finalizeInvoices = 900;
    await runImport(plan(), "co-1", "k", () => {});
    expect(upserts.length).toBeGreaterThan(before);
  });
});
