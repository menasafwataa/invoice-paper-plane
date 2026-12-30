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
 * **دورة كاملة: صنف ٢٠ → حركة → نسخة → استرجاع** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الملف بيكتب الرقم اللي على الشاشة، والمرآة بعد الاسترجاع لازم ترجّع نفس الرقم. القياس من الدوال
 * الحقيقية: `buildDeviceBackup` ثم `restoreToDevice` على نفس المخزن، وبعدها دالة عرض الشاشات.
 */
const mirror: Record<string, unknown> = {};
const countTimes = new Map<string, number>();
/**
 * **موك جزئي: الباقي من الوحدة الحقيقية** (٣٠ ديسمبر ٢٠٢٦): الموك كان بيسرّح المفاتيح اللي هو عارفها
 * بس، وكل مرة الاسترجاع يستعمل دالة جديدة (`removeOfflineEntry`، `removeOfflineEntriesByPrefix`)
 * التستات تفشل بـ«No … export is defined on the mock» — عيب في الموك مش في الكود. بقى بياخد الوحدة
 * الحقيقية ويستبدل القراءة/الكتابة اللي على المخزن بس.
 */
vi.mock("@/lib/offline-cache", async (importOriginal) => (async (): Promise<Record<string, unknown>> => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntry: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    readLinesMirror: vi.fn(async () => undefined),
    lastUserId: vi.fn(async () => "u1"),
    // **الاسترجاع بيمسح علامة «القاعدة جاهزة»** (`clearLocalDbReady` → `removeOfflineEntry`)، والموك
    // مكانش فيه الدالة — فالاسترجاع كان بيرمي والتستات تفشل بسبب الموك (٣٠ ديسمبر ٢٠٢٦).
    removeOfflineEntry: vi.fn(async (_userId: string, key: string) => {
      delete mirror[key];
      return true;
    }),
    writeOfflineEntryOnly: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
  };
  return {
    ...actual,
    ...__m,
    removeOfflineEntriesByPrefix: vi.fn(async () => 0),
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
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []) }));
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => []) }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));
/**
 * **الموك لازم تغطي كل اللي offline-cache بتناديه** (٣٠ ديسمبر ٢٠٢٦): `userKey` بتبني مفتاح المخزن من
 * `cacheScope(userId)`، والموك كان فيه `activeCompanyId` بس — فأول قراءة من المخزن بترمي
 * «No cacheScope export» والتست يفشل بسبب الموك مش بسبب الكود.
 */
vi.mock("@/lib/scope", () => ({ activeCompanyId: () => "co1", cacheScope: () => "co1", storedCompanyId: () => "co1" }));
vi.mock("@/lib/stock-count-times", () => ({ countTimesOf: () => countTimes }));

const { buildDeviceBackup, DEVICE_COPIES } = await import("./backup");
const { restoreToDevice } = await import("./restore-local");
const { applySavedStockAfterCounts } = await import("./stock-onhand");

const inv = (id: string, type: string, qty: number, at: number) => ({
  id,
  invoice_type: type,
  created_at: new Date(at).toISOString(),
  paid_amount: null,
  total: 100,
  invoice_items: [{ id: `l-${id}`, product_id: "p1", qty, unit_factor: 1, price: 50 }],
});

const shownNow = () =>
  Number(
    applySavedStockAfterCounts(
      (mirror["products"] as never[]) ?? [],
      (mirror["invoices"] as never[]) ?? [],
      countTimes,
      new Set<string>(),
    )[0]?.qty,
  );

async function cycle(label: string, seed: () => void) {
  countTimes.clear();
  for (const k of Object.keys(mirror)) delete mirror[k];
  for (const t of Object.keys(DEVICE_COPIES)) mirror[t] = [];
  mirror["products"] = [{ id: "p1", name: "صنف", qty: 20 }];
  mirror["invoice_items"] = [];
  mirror["invoices"] = [];
  seed();
  const before = shownNow();
  const file = await buildDeviceBackup();
  const fileRows = (file["products"] ?? []) as Array<{ qty: number; qty_stored?: number }>;
  const inFile = Number(fileRows[0]?.qty);
  const storedInFile = Number(fileRows[0]?.qty_stored);
  // الجهاز بيتغيّر بعد النسخة، وبعدها استرجاع
  mirror["products"] = [{ id: "p1", name: "صنف", qty: 99 }];
  mirror["invoices"] = [];
  await restoreToDevice(file, { userId: "u1", now: Date.now() });
  const after = shownNow();
  const mirrorQty = Number((mirror["products"] as Array<{ qty: number }>)[0]?.qty);
  // eslint-disable-next-line no-console
  console.log(`${label} before=${before} file=${inFile} storedInFile=${storedInFile} mirrorAfter=${mirrorQty} after=${after} diff=${after - before}`);
  return { before, inFile, after, diff: after - before };
}

beforeEach(() => {
  countTimes.clear();
});

describe("نسخة واسترجاع ورصيد الصنف — أربع دورات", () => {
  it("١) بيع ٢ من ٢٠", async () => {
    const r = await cycle("SALE", () => {
      mirror["invoices"] = [inv("i1", "cash", 2, Date.now() - 60_000)];
    });
    expect(r.before).toBe(18);
    expect(r.diff).toBe(0);
  });

  it("٢) بيع ٢ ثم جرد ١٦", async () => {
    const r = await cycle("COUNT", () => {
      const at = Date.now() - 60_000;
      mirror["invoices"] = [inv("i1", "cash", 2, at)];
      // الجرد بيكتب الرقم المعدود في المرآة ويسجّل لحظة العدّ
      mirror["products"] = [{ id: "p1", name: "صنف", qty: 16 }];
      countTimes.set("p1", Date.now() - 30_000);
    });
    expect(r.before).toBe(16);
    expect(r.diff).toBe(0);
  });

  it("٣) بيع ٢ ثم مرتجع ٢", async () => {
    const r = await cycle("RETURN", () => {
      mirror["invoices"] = [inv("i1", "cash", 2, Date.now() - 90_000), inv("i2", "sale_return", 2, Date.now() - 60_000)];
    });
    // بيع ٢ ومرتجع ٢ = البضاعة رجعت، فالرقم ٢٠ مش ١٨. المهم: قبل = بعد.
    expect(r.before).toBe(20);
    expect(r.diff).toBe(0);
  });

  it("٣ب) بيع ٤ ومرتجع ٢", async () => {
    const r = await cycle("RETURN2", () => {
      mirror["invoices"] = [inv("i1", "cash", 4, Date.now() - 90_000), inv("i2", "sale_return", 2, Date.now() - 60_000)];
    });
    expect(r.before).toBe(18);
    expect(r.diff).toBe(0);
  });

  it("٤) شراء ٥", async () => {
    const r = await cycle("PURCHASE", () => {
      mirror["invoices"] = [inv("i1", "purchase", 5, Date.now() - 60_000)];
    });
    expect(r.before).toBe(25);
    expect(r.diff).toBe(0);
  });
});
