import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
class NodeFile extends NodeBlob {
  name: string;
  lastModified = Date.now();
  constructor(parts: BlobPart[], name: string, opts?: BlobPropertyBag) {
    super(parts as ConstructorParameters<typeof NodeBlob>[0], opts);
    this.name = name;
  }
}
globalThis.File = NodeFile as unknown as typeof File;
import { describe, expect, it, vi } from "vitest";

/**
 * الطابور في **النسختين** بنفس الشكل.
 *
 * الإصلاح الأول حطّ `_pending` في نسخة الجهاز بس. نسخة السيرفر (زرار «نسخة من السيرفر») كانت
 * بتطلع من غير المستندات اللي لسه ما اترفعتش، وملف بيشبه الكامل وهو ناقص هو اللي ضيّع شغل اليوم.
 * والاختبار ده مش بيقارن كود: بيبني الملفين ويقرا اللي جواهم.
 */

const queued = [
  { uid: "q1", invoice: { party_id: "c1", invoice_type: "credit_sale", total: 500, paid_amount: 0 }, items: [], at: 1 },
];
const writes = [
  { qid: "W1", clientId: "c9", op: "payment", createdAt: 2, attempts: 0, args: { party_type: "customer", party_id: "c1", amount: 300, direction: "in" } },
];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => []),
    readLinesMirror: vi.fn(async () => undefined),
    lastUserId: vi.fn(async () => "u1"),
  };
  return {
    ...__m,
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u1" }));
vi.mock("@/lib/offline-queue", async (io) => ({ ...(await io<typeof import("./offline-queue")>()), readQueue: () => queued }));
vi.mock("@/lib/write-queue", async (io) => ({ ...(await io<typeof import("./write-queue")>()), readWrites: () => writes }));
vi.mock("@/lib/backup.functions", () => ({ listLegacyBackups: vi.fn(async () => []), loadLegacyBackup: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: () => ({
      select: () => ({
        order: () => ({ range: async () => ({ data: [], error: null }) }),
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: { store_name: "x", currency_code: "EGP", app_pin_hash: "hash" }, error: null }),
        in: () => Object.assign(Promise.resolve({ data: [], error: null }), { order: () => ({ range: async () => ({ data: [], error: null }) }) }),
      }),
    }),
    storage: { from: () => ({ upload: async () => ({ error: null }), list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    rpc: async () => ({ data: null, error: null }),
  };
  return { supabase: client };
});

import { backupFile, deviceBackupFile, readBackupFile } from "./backup";

describe("الطابور في ملف النسخة", () => {
  it("نسخة السيرفر بتشيل نفس `_pending` اللي نسخة الجهاز بتشيله", async () => {
    const fromServer = (await readBackupFile((await backupFile()).file)) as Record<string, unknown>;
    const fromDevice = (await readBackupFile((await deviceBackupFile()).file)) as Record<string, unknown>;
    const a = fromServer["_pending"] as { invoices: unknown[]; writes: unknown[] } | undefined;
    const b = fromDevice["_pending"] as { invoices: unknown[]; writes: unknown[] } | undefined;
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    // نفس المفاتيح ونفس المستندات: مستند واحد في الطابور، وواحد في طابور الكتابة.
    expect(Object.keys(a ?? {}).sort()).toEqual(Object.keys(b ?? {}).sort());
    expect(a?.invoices).toHaveLength(1);
    expect(a?.writes).toHaveLength(1);
    expect(a?.writes).toEqual(b?.writes);
  });
});
