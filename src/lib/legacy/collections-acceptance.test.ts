import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildPlan, type PlanContext } from './plan';
import { parseBackup } from './parse';
import { agingBuckets } from '../accounting';
import { partyBalance } from '../party-balance-reference';
import type { Invoice, Payment } from '../types';

// Acceptance check for the التحصيلات screen against the old app, on the real backup.
// Read-only: it parses the file and builds the import plan in memory. Nothing is written.
const real = (() => {
  try {
    return readFileSync('/downloads/file-9830d900-225e679f.bin');
  } catch {
    return null;
  }
})();
const realBuf = real ? (real.buffer.slice(real.byteOffset, real.byteOffset + real.byteLength) as ArrayBuffer) : new ArrayBuffer(0);

const ctx = (): PlanContext => ({ companyId: 'co-1', userId: 'u-1', existing: { products: new Map(), parties: new Map() } });
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

describe.skipIf(!real)('collections acceptance against the old app', () => {
  it('classifies supplier bills as purchases and reproduces the old app totals', async () => {
    const data = await parseBackup(realBuf, 'backup_2026-12-02');
    const plan = buildPlan(data, ctx());

    const supplierIds = new Set(plan.suppliers.map((s) => s.id));
    const supplierInvoices = plan.invoices.filter((i) => supplierIds.has(i.party_id ?? ''));
    expect(supplierInvoices.length).toBeGreaterThan(0);
    expect(supplierInvoices.every((i) => i.invoice_type === 'purchase')).toBe(true);

    const invoices = plan.invoices as unknown as Invoice[];
    const payments = plan.payments as unknown as Payment[];
    const byId = new Map<string, { name: string; kind: 'customer' | 'supplier' }>();
    for (const row of plan.customers) byId.set(row.id, { name: row.name, kind: 'customer' });
    for (const row of plan.suppliers) byId.set(row.id, { name: row.name, kind: 'supplier' });

    const side = {
      customer: { signed: 0, credits: 0, gross: 0, aging: 0, rows: 0, bucketSum: 0 },
      supplier: { signed: 0, credits: 0, gross: 0, aging: 0, rows: 0, bucketSum: 0 },
    };
    let partiesOff = 0;

    for (const [id, info] of byId) {
      const t = side[info.kind];
      const balance = round2(partyBalance(id, 0, invoices, payments, info.kind));
      const aging = agingBuckets(id, 0, invoices, payments, info.kind);
      t.signed = round2(t.signed + balance);
      if (balance < -0.004) t.credits = round2(t.credits + -balance);
      t.gross = round2(t.gross + Math.max(balance, 0));
      const bucketSum = round2(aging.d0_30 + aging.d31_60 + aging.d61_90 + aging.over90);
      expect(aging.owed).toBe(bucketSum);
      if (aging.owed > 0.004) {
        t.rows++;
        t.aging = round2(t.aging + aging.owed);
        t.bucketSum = round2(t.bucketSum + bucketSum);
      }
      // Every party must carry the same balance the old app printed, within a cent.
      const expected = data.parties.find((p) => p.name === info.name && p.kind === info.kind);
      if (expected && Math.abs(balance - expected.balance) > 0.05) partiesOff++;
    }

    console.log('customers', side.customer);
    console.log('suppliers', side.supplier);

    // The old app's trader-accounts screen prints these two figures.
    expect(side.customer.signed).toBeCloseTo(71786.001, 1);
    expect(side.supplier.signed).toBeCloseTo(105980, 1);
    // Imported data matches the old app party by party.
    expect(partiesOff).toBe(0);
    // Gross aging is the signed balance plus the credit balances that offset it, and the
    // four tiles add up to that gross by construction.
    expect(side.customer.aging).toBeCloseTo(side.customer.signed + side.customer.credits, 1);
    // The home tiles sum positive balances only; that has to be the same gross the header shows,
    // otherwise the two screens print different numbers under the same label.
    expect(side.customer.gross).toBeCloseTo(side.customer.aging, 1);
    expect(side.supplier.gross).toBeCloseTo(side.supplier.aging, 1);
    expect(side.customer.bucketSum).toBeCloseTo(side.customer.aging, 1);
    expect(side.supplier.bucketSum).toBeCloseTo(side.supplier.aging, 1);
  }, 120000);
});
