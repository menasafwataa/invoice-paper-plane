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
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **صفحة وقعت مش معناها إن الجدول مش موجود** (٢٢ ديسمبر ٢٠٢٦).
 *
 * النسخة كانت بتسيب الجدول كله أول ما صفحة واحدة تفشل: ترجع لمرآة الجهاز — وهي ناقصة أصلًا —
 * أو تعلن الجدول ناقص. مينا بعت نسخة ناقصة وهو شايفها كاملة. دلوقتي الصفحة بتتطلب تاني على نفس
 * المكان، والجدول اللي رجع من الجهاز بيتسأل عليه السيرفر تاني في الآخر.
 */

/** كم مرة الصفحة الواحدة تفشل قبل ما ترجع. `page 0` من كل جدول بتنجح دايمًا. */
let failPlan: Record<string, { from: number; times: number }> = {};
let seen: Record<string, number> = {};
const tablePage = (t: string, from: number): { data: unknown[]; error: null } => {
  const key = `${t}@${from}`;
  seen[key] = (seen[key] ?? 0) + 1;
  const plan = failPlan[t];
  if (plan && plan.from === from && seen[key] <= plan.times) {
    throw new Error("canceling statement due to statement timeout");
  }
  if (t === "invoices" && from === 0) return { data: Array.from({ length: 1000 }, (_, i) => ({ id: `s${i}` })), error: null };
  if (t === "invoices" && from === 1000) return { data: [{ id: "s1000" }, { id: "s1001" }, { id: "s1002" }], error: null };
  if (t === "products" && from === 0) return { data: [{ id: "p1", name: "صنف من السيرفر" }], error: null };
  return { data: [], error: null };
};

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    // المرآة على الجهاز: خمس صفوف بس — النسخة اللي كانت بتطلع ناقصة وهي شايفة نفسها كاملة.
    readOfflineEntry: vi.fn(async (key: string) =>
      key === "invoices" || key === "products" ? [{ id: "d1" }, { id: "d2" }, { id: "d3" }, { id: "d4" }, { id: "d5" }] : undefined,
    ),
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
vi.mock("@/lib/offline-queue", async (io) => ({ ...(await io<typeof import("./offline-queue")>()), readQueue: () => [] }));
vi.mock("@/lib/write-queue", async (io) => ({ ...(await io<typeof import("./write-queue")>()), readWrites: () => [] }));
vi.mock("@/lib/backup.functions", () => ({ listLegacyBackups: vi.fn(async () => []), loadLegacyBackup: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => {
  const page = (t: string, from: number) => {
    const answer = (async () => tablePage(t, from))();
    return { abortSignal: () => answer, then: (res: (v: unknown) => unknown) => answer.then(res), catch: (rej: (e: unknown) => unknown) => answer.catch(rej) };
  };
  const chain = (t: string) => ({
    select: () => ({
      order: () => ({ range: (from: number) => page(t, from) }),
      range: (from: number) => page(t, from),
      limit: () => page(t, 0),
      maybeSingle: async () => ({ data: { store_name: "x", currency_code: "EGP", app_pin_hash: "hash" }, error: null }),
      in: () => Object.assign(Promise.resolve({ data: [], error: null }), { order: () => ({ range: async () => ({ data: [], error: null }) }) }),
    }),
  });
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: (t: string) => chain(t),
    storage: { from: () => ({ upload: async () => ({ error: null }), list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    rpc: async () => ({ data: null, error: null }),
  };
  return { supabase: client };
});

import { buildBackup } from "./backup";

beforeEach(() => {
  failPlan = {};
  seen = {};
});

describe("النسخة بتكمّل الجدول اللي صفحة منه وقعت", () => {
  it("صفحة فشلت مرة ورجعت: الجدول كامل من السيرفر، مش خمس صفوف من الموبايل", async () => {
    failPlan = { invoices: { from: 1000, times: 1 } };
    const backup = await buildBackup();
    const meta = backup["_meta"] as { device: string[]; missing: string[]; complete: boolean };
    expect((backup["invoices"] as unknown[]).length).toBe(1003);
    expect(meta.device).not.toContain("invoices");
    expect(meta.missing).not.toContain("invoices");
    expect(meta.complete).toBe(true);
  });

  it("جدول فشل تمامًا في الأول ورجع في الآخر: بيتقرا كله من السيرفر", async () => {
    // ٣ محاولات في القراءة الأولى + ٣ في المرور الأخير: أول ٣ بس بتفشل.
    failPlan = { products: { from: 0, times: 3 } };
    const backup = await buildBackup();
    const meta = backup["_meta"] as { device: string[]; missing: string[] };
    expect(backup["products"]).toEqual([{ id: "p1", name: "صنف من السيرفر" }]);
    expect(meta.device).not.toContain("products");
    expect(meta.missing).not.toContain("products");
  });

  it("ولو النت مش موجود خالص، الجدول بيتعلّم ناقص بالاسم", async () => {
    failPlan = { products: { from: 0, times: 99 } };
    const backup = await buildBackup();
    const meta = backup["_meta"] as { device: string[]; missing: string[]; complete: boolean };
    // المرآة فيها ٥ صفوف، فالملف بيشيلها **وبيقول** إنها من الموبايل.
    expect(meta.device).toContain("products");
    expect(meta.complete).toBe(false);
  });
});
