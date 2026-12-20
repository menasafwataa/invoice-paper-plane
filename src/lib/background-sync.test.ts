import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createSyncScheduler, SYNC_GAP_MS, SYNC_MAX_WAIT_MS, SYNC_QUIET_MS } from "./sync-scheduler";
import { keysForOps } from "./sync-refresh";
import { stripComments } from "@/test/strip-comments";

/**
 * P56: the background sync, out of the way.
 *
 * Mena, 18 December 2026: with the network up the app was heavy and the accounts screen sat on an
 * empty skeleton. Every queued change started a full cycle — a warm-up, a number reservation, a
 * pass over both queues, then `invalidateQueries()` with no keys, which read every list back
 * (10667 invoices for one voucher).
 *
 * These tests pin the two halves of the fix: the scheduler's behaviour (one cycle per burst, one at
 * a time, nothing while hidden or offline) and the wiring (the cycle is asked for through it, and
 * the lists that are read again are the ones a landed write changed).
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type Harness = {
  scheduler: ReturnType<typeof createSyncScheduler>;
  runs: () => number;
  advance: (ms: number) => Promise<void>;
  idle: () => Promise<void>;
  set: (patch: { online?: boolean; hidden?: boolean }) => void;
  timers: () => number;
  finish: () => Promise<void>;
};

function harness(opts: { hold?: boolean } = {}): Harness {
  let time = 0;
  let nextId = 1;
  const timers: Array<{ id: number; at: number; fn: () => void }> = [];
  const idleQueue: Array<() => void> = [];
  const state = { online: true, hidden: false, runs: 0 };
  let release: (() => void) | null = null;

  const scheduler = createSyncScheduler({
    run: () => {
      state.runs += 1;
      // A cycle that is still running: the test decides when it ends.
      if (!opts.hold) return Promise.resolve();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    isOnline: () => state.online,
    isHidden: () => state.hidden,
    now: () => time,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, at: time + ms, fn });
      return id;
    },
    clearTimer: (id) => {
      const at = timers.findIndex((t) => t.id === id);
      if (at >= 0) timers.splice(at, 1);
    },
    whenIdle: (fn) => {
      idleQueue.push(fn);
    },
  });

  const advance = async (ms: number) => {
    time += ms;
    for (;;) {
      const due = [...timers].filter((t) => t.at <= time).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      due.fn();
      await settle();
    }
    await settle();
  };

  const idle = async () => {
    for (const fn of idleQueue.splice(0)) fn();
    await settle();
  };

  const finish = async () => {
    const end = release;
    release = null;
    end?.();
    await settle();
    await settle();
  };

  return {
    scheduler,
    runs: () => state.runs,
    advance,
    idle,
    finish,
    set: (patch) => {
      if (patch.online !== undefined) state.online = patch.online;
      if (patch.hidden !== undefined) state.hidden = patch.hidden;
    },
    timers: () => timers.length,
  };
}

describe("one cycle per burst of changes", () => {
  it("five saves in a row start one cycle, not five", async () => {
    const h = harness();
    for (let i = 0; i < 5; i++) h.scheduler.request();
    await h.advance(SYNC_QUIET_MS);
    await h.idle();
    expect(h.runs()).toBe(1);
  });

  it("nothing runs before the quiet window is over", async () => {
    const h = harness();
    h.scheduler.request();
    await h.advance(SYNC_QUIET_MS - 100);
    expect(h.runs()).toBe(0);
    await h.advance(100);
    await h.idle();
    expect(h.runs()).toBe(1);
  });

  it("a burst that never stops still starts a cycle at the ceiling", async () => {
    const h = harness();
    // A change every 100ms, for ever: the quiet window keeps being pushed back.
    for (let waited = 0; waited <= SYNC_MAX_WAIT_MS; waited += 100) {
      h.scheduler.request();
      await h.advance(100);
    }
    await h.idle();
    expect(h.runs()).toBeGreaterThan(0);
  });

  it("a save during a running cycle waits for it, then gets one more cycle", async () => {
    const h = harness({ hold: true });
    h.scheduler.request();
    await h.advance(SYNC_QUIET_MS);
    await h.idle();
    expect(h.runs()).toBe(1);
    // A change arrives while the first cycle is still in the air: no second cycle beside it.
    h.scheduler.request();
    await h.advance(SYNC_QUIET_MS * 2);
    await h.idle();
    expect(h.runs()).toBe(1);
    // The first cycle ends, and the change that waited gets its own cycle after the gap.
    await h.finish();
    await h.advance(SYNC_GAP_MS);
    await h.idle();
    expect(h.runs()).toBe(2);
  });
});

describe("nothing runs when it cannot land, or when he is not looking", () => {
  it("with no connection a request starts nothing at all", async () => {
    const h = harness();
    h.set({ online: false });
    h.scheduler.request();
    await h.advance(SYNC_QUIET_MS * 2);
    await h.idle();
    expect(h.runs()).toBe(0);
    expect(h.timers()).toBe(0);
  });

  it("a cycle that was due while the phone went offline stops instead of waiting", async () => {
    const h = harness();
    h.scheduler.request();
    h.set({ online: false });
    await h.advance(SYNC_QUIET_MS);
    await h.idle();
    expect(h.runs()).toBe(0);
  });

  it("in the background the cycle is held, and starts when he comes back", async () => {
    const h = harness();
    h.set({ hidden: true });
    h.scheduler.request();
    await h.advance(SYNC_QUIET_MS);
    await h.idle();
    expect(h.runs()).toBe(0);
    h.set({ hidden: false });
    h.scheduler.onVisible();
    await h.advance(0);
    await h.idle();
    expect(h.runs()).toBe(1);
  });

  it("a cycle starts in an idle slot, not inside the frame he is drawing", async () => {
    const h = harness();
    h.scheduler.request();
    await h.advance(SYNC_QUIET_MS);
    // The timer fired, but nothing has run yet: the work is waiting for an idle slot.
    expect(h.runs()).toBe(0);
    await h.idle();
    expect(h.runs()).toBe(1);
  });

  it("stop() clears what was waiting", async () => {
    const h = harness();
    h.scheduler.request();
    h.scheduler.stop();
    await h.advance(SYNC_QUIET_MS * 2);
    await h.idle();
    expect(h.runs()).toBe(0);
  });
});

describe("the app asks for a cycle through the scheduler", () => {
  const route = read("src/routes/_authenticated/route.tsx");

  it("a queued save asks for a cycle instead of running a full pass", () => {
    expect(route).toContain('window.addEventListener("oqueue-flush", () => scheduler.request())');
    // The old wiring: every queued change ran the warm-up, the numbers and the pass.
    expect(stripComments(route)).not.toContain('window.addEventListener("oqueue-flush", update)');
  });

  it("the interval and the return to the app go through the same gate", () => {
    expect(route).toContain("readWrites(user.id).length > 0)) scheduler.request();");
    expect(route).toContain("scheduler.onVisible();");
    expect(route).toContain("scheduler.stop();");
  });

  it("one pass at a time, with no second pass started behind it", () => {
    expect(route).toContain("if (flushing) return;");
    expect(stripComments(route)).not.toContain("again = true;");
  });
});

describe("what is read again is what the landed writes changed", () => {
  const route = read("src/routes/_authenticated/route.tsx");

  it("no blanket invalidateQueries() anywhere in the sync cycle", () => {
    // `invalidateQueries()` with no keys is the read of every list — the whole invoice history for
    // one voucher. The sync uses the two targeted refreshers instead.
    const cycle = route.slice(route.indexOf("const flush = async () => {"), route.indexOf("const scheduler = createSyncScheduler"));
    expect(cycle.length).toBeGreaterThan(1000);
    expect(cycle).not.toMatch(/qc\.invalidateQueries\(\)/);
    expect(cycle).toContain("refreshAfterInvoiceChange(qc)");
    expect(cycle).toContain("refreshLandedWrites(qc, landedOps)");
  });

  it("a landed expense, party or item does not pull the invoice history", () => {
    const map = read("src/lib/sync-refresh.ts");
    const table = map.slice(map.indexOf("const KEYS:"), map.indexOf("/** Every list the given landed writes"));
    // **بالأوب نفسه، مش بالنص كله** (٢٠ ديسمبر ٢٠٢٦): الحارس كان بيمنع كلمة "invoices" في الجدول
    // كله، فكان بيمنع كمان إن حذف فاتورة يقول إن تاريخ الفواتير اتغيّر — وهو ده بالظبط اللي بيسيب
    // القايمة والأرصدة على صف اتشال. القاعدة المقصودة: الكتابة اللي مش على فاتورة ما تنزّلش تاريخ
    // الفواتير؛ الكتابة على فاتورة بتقول إنه اتغيّر.
    expect(keysForOps(["expense", "party", "product", "payment", "stock_movement", "sheet_import"])).not.toContain("invoices");
    expect(keysForOps(["invoice_delete"])).toContain("invoices");
    // ...but each op still names the lists it does change.
    expect(table).toContain('expense: ["expenses"');
    expect(table).toContain('party: ["customers", "suppliers"');
    expect(table).toContain('product: ["products"');
  });
});

describe("offline cancels a request instead of waiting for a timeout", () => {
  it("both queues cancel the attempt the moment the link drops", () => {
    const writes = read("src/lib/write-queue.ts");
    expect(writes).toContain("cancelWhenOffline(runWrite(entry, entry.clientId, true, userId), isOnline)");
    // Being offline is not a refusal: the document keeps its place and its wait.
    expect(writes).toContain("if (isOfflineNow(e)) break;");
    const invoices = read("src/lib/offline-queue.ts");
    expect(invoices).toContain("cancelWhenOffline(send(invoice, entry.items, entry.localId, entry.extraPayment), isOnline)");
    expect(invoices).toContain("cancelWhenOffline(sendUpdate(entry.invoiceId, entry.invoice, entry.items, entry.paidParts, entry.updatedAt), isOnline)");
  });

  it("the two passes hand the thread back between documents", () => {
    expect(read("src/lib/write-queue.ts")).toContain("await yieldToUi();");
    expect(read("src/lib/offline-queue.ts")).toContain("await yieldToUi();");
  });

  it("a request made with the phone already offline rejects at once", async () => {
    const { cancelWhenOffline, isOfflineNow } = await import("./offline-errors");
    // The queue hands its own answer in, so this is the same predicate the pass itself reads.
    const never = new Promise<void>(() => undefined);
    let caught: unknown = null;
    await cancelWhenOffline(never, () => false).catch((e) => {
      caught = e;
    });
    expect(isOfflineNow(caught)).toBe(true);
  });
});
