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
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * المستندات اللي لسه ما اترفعتش (الطابور) لازم تبان في ملف النسخة الاحتياطية.
 *
 * ملف النسخة كان بيشيل مرايا الجهاز بس — يعني المستند اللي اتعمل أوفلاين وما اترفعش **ما كانش
 * موجود في النسخة**. وده كمان اللي كان بيمنع مطابقة الأرقام: الفرق بين شاشة مينا والسيرفر جاي من
 * الـ7 مستندات دي، وما كانش فيه طريقة نشوفها من بره الجهاز.
 *
 * الملف بيشيلهم **للقراءة بس** (`_pending`)، مش بيتحطوا في الاسترجاع: إعادة رفع مستندات من ملف قديم
 * قرار تاني، ولسه محتاج موافقة.
 */
const serverCalls: string[] = [];
vi.mock("@/integrations/supabase/client", () => {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      serverCalls.push(String(prop));
      throw new Error(`نسخة الجهاز ممنوع تنادي السيرفر (${String(prop)})`);
    },
  };
  return { supabase: new Proxy({}, handler) };
});

const mirror: Record<string, unknown> = {};
const restored: string[] = [];
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => (key in mirror ? mirror[key] : [])),
    readLinesMirror: vi.fn(async () => undefined),
    lastUserId: vi.fn(async () => "u1"),
    writeOfflineEntry: vi.fn(async (_u: string, key: string) => void restored.push(key)),
    /**
     * ٣١ ديسمبر ٢٠٢٦: الاسترجاع بقى بينادي `removeOfflineEntry` كمان (مسح صف قبل الكتابة)،
     * والمحاكاة كانت ناقصاها فالموديول كله بيرمي. نفس اللي بيتحفظ: اسم الصف.
     */
    removeOfflineEntry: vi.fn(async (_u: string, key: string) => void restored.push(key)),
    // ٣١ ديسمبر ٢٠٢٦: نفس السبب — الاسترجاع بيمسح بالبادئة كمان.
    removeOfflineEntriesByPrefix: vi.fn(async (_u: string, prefix: string) => void restored.push(prefix)),
  };
  return {
    ...__m,
    writeOfflineEntryAnyName: async (userId: string, name: string, entry: unknown) => {
      const base = String(name).split(":")[0] ?? "";
      for (const alias of base && base !== name ? [name, base] : [name]) {
        await (__m as any).writeOfflineEntry(userId, alias, entry);
      }
    },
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
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u1" }));
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));

const queue = [
  { uid: "q1", invoice: { party_id: "c1", invoice_type: "credit_sale", total: 500, paid_amount: 0 }, items: [], at: 1 },
];
const writes = [
  { qid: "W1", clientId: "c9", op: "payment", createdAt: 2, attempts: 0, args: { party_type: "customer", party_id: "c1", amount: 300, direction: "in" } },
];
vi.mock("@/lib/offline-queue", async (io) => ({ ...(await io<typeof import("./offline-queue")>()), readQueue: () => queue }));
vi.mock("@/lib/write-queue", async (io) => ({ ...(await io<typeof import("./write-queue")>()), readWrites: () => writes }));

import { buildDeviceBackup, readBackupFile, deviceBackupFile, withoutReconcileMovements } from "./backup";
import { restoreToDevice } from "./restore-local";

const HOME = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/index.tsx"), "utf8");

beforeEach(() => {
  serverCalls.length = 0;
  for (const k of Object.keys(mirror)) delete mirror[k];
  mirror["invoices"] = [{ id: "i1", total: 300 }];
  mirror["payments"] = [{ id: "pay1", amount: 100 }];
  mirror["settings"] = [{ store_name: "المندوب" }];
});

describe("الطابور في ملف النسخة", () => {
  it("بيتحفظ في الملف للقراءة، ومش بيتحط في الاسترجاع", async () => {
    const backup = await buildDeviceBackup();
    const pending = backup["_pending"] as { invoices: unknown[]; writes: unknown[] };
    expect(pending.invoices).toHaveLength(1);
    expect(pending.writes).toHaveLength(1);
    // الملف بيتقرا وبيوصل للطابور زي ما هو.
    const built = await deviceBackupFile();
    const parsed = (await readBackupFile(built.file)) as Record<string, unknown>;
    expect((parsed["_pending"] as { writes: unknown[] }).writes).toHaveLength(1);
    // والاسترجاع بيتخطاهم: مفيش إعادة رفع مستندات من ملف.
    const r = await restoreToDevice(parsed, { userId: "u1" });
    expect(r.skipped.some((t) => t.startsWith("_"))).toBe(false);
    expect(serverCalls).toEqual([]);
  });
});

describe("سطر «لسه ما اترفعش» على الرئيسية", () => {
  it("الرئيسية بتعد المستندات المعلّقة وبتعرضها تحت الأرصدة، وتخفيها لو الطابور فاضي", () => {
    expect(HOME).toContain("countPendingDocuments(");
    /**
     * ٢٣ ديسمبر ٢٠٢٦ (قرار الوالد): كلمة واحدة للطابور في كل مكان — **تغيير** — بدل «مستند» في
     * الكارت و«تغيير» في البانر و«حركة» في التوست. النص اتغيّر، والحارس زي ما هو: الرئيسية بتعدّ
     * المستندات المعلّقة وبتعرض السطر بس لما يكون فيه حاجة معلّقة.
     */
    expect(HOME).toContain("شامل {n} تغيير لسه ما اترفعش");
    expect(HOME).toMatch(/pendingDocs > 0/);
  });
});

describe("حركات إصلاح المخزون في الملف", () => {
  it("ما بتخرجش في النسخة: السيرفر بيرفض النوع ده", async () => {
    mirror["stock_movements"] = [
      { id: "m1", product_id: "p1", kind: "count", delta: 5, qty_before: 0, qty_after: 5, created_at: "2026-12-20T10:00:00Z" },
      { id: "m2", product_id: "p1", invoice_id: "i1", kind: "invoice", delta: 10, qty_before: 5, qty_after: 15, created_at: "2026-12-20T11:00:00Z" },
    ];
    const backup = await buildDeviceBackup();
    const rows = backup["stock_movements"] as Array<{ id: string; kind: string }>;
    // **الملف كامل**: الحركتين جواه — مينفعش حد يقول النسخة ناقصة.
    expect(rows.map((r) => r.id).sort()).toEqual(["m1", "m2"]);
    // واللي بيروح للسيرفر بس هو اللي يقدر يقبله.
    const forServer = withoutReconcileMovements({ stock_movements: rows })["stock_movements"] as Array<{ id: string }>;
    expect(forServer.map((r) => r.id)).toEqual(["m1"]);
  });
});
