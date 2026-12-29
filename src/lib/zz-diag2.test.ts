import { describe, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { receivablesReport } from "./receivables";
import type { Invoice, Party, Payment } from "./types";

const SEVEN: Array<[string, string, "customer" | "supplier"]> = [
  ["d5eb2004-0be5-5bd8-ae31-e31d20465fd7", "مينا", "customer"],
  ["f8b98be2-5e56-58d8-a4b9-bb590d7e08c1", "المحفظه", "customer"],
  ["6f50e746-225f-5ff9-830e-579f2737228f", "نقدي", "customer"],
  ["da4fd475-b189-5ed8-8dd8-6b636c64ea41", "جرد العربية", "supplier"],
  ["eff49c8d-d86e-547e-9844-2644856ef7c7", "العربية", "customer"],
  ["eb27605c-2956-5d71-8d6a-98b5fe5d5496", "كرتونة", "customer"],
  ["c4b4dd68-b8ef-5206-a106-fab978a4a3c2", "جهاز العربية", "customer"],
];
const r2 = (n: number) => Math.round(n * 100) / 100;

describe("diag2", () => {
  it("per-account delta", () => {
    const db = JSON.parse(gunzipSync(readFileSync("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).toString("utf8"));
    const t = db.tables ?? db;
    const customers = (t.customers ?? []) as Party[];
    const suppliers = (t.suppliers ?? []) as Party[];
    const invoices = (t.invoices ?? []) as Invoice[];
    const payments = (t.payments ?? []) as Payment[];
    const all = [...customers, ...suppliers];
    const base = receivablesReport({ customers, invoices, payments });
    console.log("BASE", base.total, "count", base.count, "internalRows", base.internal.map(r => `${r.name}=${r.balance}`).join(" | "));
    const setId = new Set(SEVEN.map(s => s[0]));
    const withAll = receivablesReport({ customers, invoices, payments, internalIds: setId });
    console.log("ALL7", withAll.total, "count", withAll.count, "internal", withAll.internal.map(r => `${r.name}=${r.balance}`).join(" | "));
    // each one alone
    for (const [id, name] of SEVEN) {
      const one = receivablesReport({ customers, invoices, payments, internalIds: new Set([id]) });
      console.log(`ONE ${name.padEnd(12)} total=${one.total} delta=${r2(one.total - base.total)} count=${one.count}`);
    }
    // supplier side
    const supBase = receivablesReport({ customers: suppliers, invoices, payments });
    const supOne = receivablesReport({ customers: suppliers, invoices, payments, internalIds: new Set(["da4fd475-b189-5ed8-8dd8-6b636c64ea41"]) });
    console.log("SUPPLIERS base", supBase.total, "count", supBase.count, "| after", supOne.total, "count", supOne.count);
    console.log("PARTY EXISTS", SEVEN.map(([id, name]) => `${name}:${all.some(p => p.id === id) ? "yes" : "NO"}`).join(" "));
  }, 120000);
});
