import { describe, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { deviceBalancesFor } from "./party-balances";
import { displayedBalance } from "./accounting";
import type { Invoice, Party, Payment } from "./types";

describe("parties screen cost", () => {
  it("measures", () => {
    const db = JSON.parse(gunzipSync(readFileSync("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).toString("utf8"));
    const t = db.tables ?? db;
    const customers = (t.customers ?? []) as Party[];
    const suppliers = (t.suppliers ?? []) as Party[];
    const invoices = (t.invoices ?? []) as Invoice[];
    const payments = (t.payments ?? []) as Payment[];
    const parties = [...customers, ...suppliers];

    let t0 = Date.now();
    const map = deviceBalancesFor(parties, invoices, payments);
    const tBalances = Date.now() - t0;

    t0 = Date.now();
    const balMap = { map, disagreements: [], trusted: true } as unknown as Parameters<typeof displayedBalance>[0];
    const ids: number[] = [];
    for (const p of parties) ids.push(displayedBalance(balMap, "customer", p.id, Number(p.opening_balance) || 0, undefined));
    const tDisplay = Date.now() - t0;

    t0 = Date.now();
    const collator = new Intl.Collator("ar");
    const sorted = [...parties].sort((a, b) => collator.compare(String(a.name), String(b.name)));
    const tSort = Date.now() - t0;

    console.log(JSON.stringify({ parties: parties.length, invoices: invoices.length, payments: payments.length, deviceBalancesFor_ms: tBalances, displayedBalance_xN_ms: tDisplay, sort_ms: tSort, sample: ids.slice(0, 3), sorted: sorted.length }));
  }, 120000);
});
