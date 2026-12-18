import { describe, expect, it } from "vitest";

import { applyQueuedVisitWrites, pendingAsVisits } from "./pending";
import type { QueuedWrite } from "./write-queue";
import type { Visit } from "./types";

/**
 * A visit recorded with no connection used to live in the screen's own cache and nowhere else, so a
 * reload in the street lost it until the queue reached the server. It is read from the queue now.
 */
const visitWrite = (clientId: string, name: string, createdAt: number): QueuedWrite =>
  ({ op: "visit", args: { customer_id: "cust-a", customer_name: name, note: null }, qid: clientId, clientId, createdAt, attempts: 0 }) as unknown as QueuedWrite;

describe("a visit recorded with no connection", () => {
  it("is on the list from the queue, not from a screen cache", () => {
    const rows = pendingAsVisits([visitWrite("q-1", "عميل أ", Date.parse("2026-12-14T09:00:00Z"))]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ customer_id: "cust-a", customer_name: "عميل أ", visited_at: "2026-12-14T09:00:00.000Z" });
  });

  it("stays on the list after a reload, when the server list is empty", () => {
    const rows = applyQueuedVisitWrites([], [visitWrite("q-1", "عميل أ", Date.now())]);
    expect(rows).toHaveLength(1);
  });

  it("is added to the rows the server already has, once", () => {
    const server: Visit[] = [{ id: "v-1", customer_id: "cust-b", customer_name: "عميل ب", note: null, visited_at: "2026-12-14T08:00:00.000Z" }];
    const rows = applyQueuedVisitWrites(server, [visitWrite("q-1", "عميل أ", Date.now())]);
    expect(rows.map((r) => r.customer_name)).toEqual(["عميل أ", "عميل ب"]);
  });

  it("leaves nothing behind once the queue is empty", () => {
    expect(applyQueuedVisitWrites([], [])).toEqual([]);
  });
});
