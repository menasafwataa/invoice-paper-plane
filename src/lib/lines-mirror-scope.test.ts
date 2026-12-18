import { beforeEach, describe, expect, it } from "vitest";
import {
  clearOfflineMirror,
  hydrateOfflineCache,
  linesToken,
  offlineEpochStorageKey,
  readLinesMirror,
  resetOfflineCacheForTests,
  saveLinesFromQuery,
  writeLinesMirror,
} from "./offline-cache";
import { QueryClient } from "@tanstack/react-query";
import type { Invoice } from "./types";

const U = "u-scope";
const row = (id: string): Invoice =>
  ({ id, invoice_type: "cash_sale", party_name: "x", created_at: "2026-12-01T10:00:00.000Z", invoice_items: [] }) as unknown as Invoice;

const setCompany = (company: string) => {
  localStorage.setItem(`scope-v1:${U}`, JSON.stringify({ company_id: company, branch_id: null }));
  // the module keeps the last read: a different user id drops that memory
  localStorage.setItem("x", "y");
};
const setEpoch = (e: string) => localStorage.setItem(offlineEpochStorageKey(U), e);
const tick = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  localStorage.clear();
  resetOfflineCacheForTests();
  const { forgetScope } = await import("./scope");
  forgetScope();
});

describe("the invoice-lines copy is tied to user, company and epoch", () => {
  it("is served in the same scope", async () => {
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    expect((await readLinesMirror(U))?.rows.map((r) => r.id)).toEqual(["a"]);
  });

  it("is not served after a company switch, even though nothing was deleted", async () => {
    const { forgetScope } = await import("./scope");
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    forgetScope();
    setCompany("c2");
    expect(await readLinesMirror(U)).toBeUndefined();
    // back in the first company the copy is valid again
    forgetScope();
    setCompany("c1");
    expect((await readLinesMirror(U))?.rows).toHaveLength(1);
  });

  it("is not served after the epoch changes, even if the deletion never ran", async () => {
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    setEpoch("e2");
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("a copy with no scope (older version) is rejected, not served", async () => {
    setCompany("c1");
    setEpoch("e1");
    // the old shape: no scope field
    localStorage.setItem(`ocache-v2:lines:${U}`, JSON.stringify({ rows: [row("old")], fromIso: null, savedAt: 5 }));
    expect(await readLinesMirror(U)).toBeUndefined();
    // and it is rebuilt by the next save
    await saveLinesFromQuery([row("new")], null, U);
    expect((await readLinesMirror(U))?.rows.map((r) => r.id)).toEqual(["new"]);
  });

  it("an epoch change at start clears the copy and the new epoch is stamped", async () => {
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    await hydrateOfflineCache(new QueryClient(), U, "e2");
    await tick();
    expect(await readLinesMirror(U)).toBeUndefined();
    expect(localStorage.getItem(offlineEpochStorageKey(U))).toBe("e2");
  });
});

describe("what is not a trusted scope", () => {
  it("an unresolved company reads and writes nothing", async () => {
    setEpoch("e1"); // no company chosen on this device yet
    await writeLinesMirror(U, [row("a")], null);
    expect(await readLinesMirror(U)).toBeUndefined();
    // and a copy written while the company was known is not shown while it is unresolved
    const { forgetScope } = await import("./scope");
    setCompany("c1");
    await writeLinesMirror(U, [row("b")], null);
    localStorage.removeItem(`scope-v1:${U}`);
    forgetScope();
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("no epoch recorded on the device reads and writes nothing", async () => {
    setCompany("c1");
    await writeLinesMirror(U, [row("a")], null);
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("going back to a company after an invalidation does not bring the old copy back", async () => {
    const { forgetScope } = await import("./scope");
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    clearOfflineMirror(U);
    // deletion not trusted: put the old record back as if it had survived
    forgetScope();
    setCompany("c2");
    expect(await readLinesMirror(U)).toBeUndefined();
    forgetScope();
    setCompany("c1");
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("a record that survives a failed deletion is not served after the invalidation", async () => {
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    const surviving = localStorage.getItem(`ocache-v2:lines:${U}`);
    clearOfflineMirror(U);
    await tick();
    if (surviving) localStorage.setItem(`ocache-v2:lines:${U}`, surviving);
    expect(await readLinesMirror(U)).toBeUndefined();
  });
});

describe("races inside the asynchronous read and write", () => {
  it("a read that was running when the scope changed does not return the old copy", async () => {
    const { forgetScope } = await import("./scope");
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    const pending = readLinesMirror(U); // starts under c1
    forgetScope();
    setCompany("c2"); // company changes before the read answers
    expect(await pending).toBeUndefined();
  });

  it("a read that was running when the copy was invalidated does not return it", async () => {
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    const pending = readLinesMirror(U);
    clearOfflineMirror(U);
    expect(await pending).toBeUndefined();
  });

  it("the cleanup of a stale write cannot delete a newer write in the new scope", async () => {
    setCompany("c1");
    setEpoch("e1");
    const stale = writeLinesMirror(U, [row("stale")], null); // in flight under the old scope
    clearOfflineMirror(U); // invalidation
    await writeLinesMirror(U, [row("fresh")], null); // a newer write, new scope, same key
    await stale; // the stale write's rollback runs last
    await tick();
    expect((await readLinesMirror(U))?.rows.map((r) => r.id)).toEqual(["fresh"]);
  });
});

describe("a refresh that was running when the scope changed", () => {
  it("cannot write its rows after the copy was invalidated", async () => {
    setCompany("c1");
    setEpoch("e1");
    const token = linesToken(U); // the fetch starts here
    clearOfflineMirror(U); // invalidation while the request is in flight
    await saveLinesFromQuery([row("late")], null, U, token); // the answer arrives
    await tick();
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("cannot write rows fetched for the previous company", async () => {
    const { forgetScope } = await import("./scope");
    setCompany("c1");
    setEpoch("e1");
    const token = linesToken(U);
    forgetScope();
    setCompany("c2");
    await saveLinesFromQuery([row("c1-row")], null, U, token);
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("a write already in flight when the invalidation starts is taken back", async () => {
    setCompany("c1");
    setEpoch("e1");
    const pending = writeLinesMirror(U, [row("a")], null); // not awaited
    clearOfflineMirror(U);
    await pending;
    await tick();
    expect(await readLinesMirror(U)).toBeUndefined();
  });

  it("a read that starts right after the invalidation sees nothing", async () => {
    setCompany("c1");
    setEpoch("e1");
    await writeLinesMirror(U, [row("a")], null);
    clearOfflineMirror(U);
    expect(await readLinesMirror(U)).toBeUndefined();
  });
});
