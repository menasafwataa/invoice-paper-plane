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
 * **نسخة الجهاز الكاملة: `_meta.complete` بتبقى `true`** (٢٢ ديسمبر ٢٠٢٦).
 *
 * النسخة دي هي التأمين الوحيد بعد ما البرنامج بقى محلي: لو `complete` عمرها ما بقت `true`، النسخة
 * التلقائية اليومية ما بتحفظش ملف أبدًا (`runAutoBackup` بيسيب اليوم مفتوح للنسخة الناقصة) — يعني
 * جهاز بيضيع ومفيش نسخة.
 *
 * الاختبار بيملا **كل جدول في `BACKUP_COVERAGE`** على الجهاز، وبيسأل: الملف بيتعلّم كامل؟
 */
const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    readLinesMirror: vi.fn(async () => undefined),
    // الجهاز عليه مستخدم، والطابور فاضي: النسخة مش ناقصة عشان مستندات لسه ما اترفعتش.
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
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []) }));
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => []) }));

const { BACKUP_COVERAGE, DEVICE_COPIES, deviceBackupCoverage, deviceBackupFile, readBackupFile } = await import("./backup");

beforeEach(() => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  for (const table of BACKUP_COVERAGE) {
    if (table === "app_settings") continue;
    const key = DEVICE_COPIES[table] ?? table;
    mirror[key] = [{ id: `${table}-1`, name: table }];
  }
  // الإعدادات بتتصدّر بفرعها الخاص (`settings`).
  mirror["settings"] = [{ store_name: "المندوب" }];
});

describe("نسخة الجهاز الكاملة", () => {
  it("كل الجداول موجودة على الجهاز ← الملف بيتعلّم complete = true", async () => {
    const built = await deviceBackupFile();
    const parsed = (await readBackupFile(built.file)) as Record<string, unknown>;
    const meta = parsed["_meta"] as { complete?: boolean; missing?: string[]; unavailable?: string[] };
    expect(meta.missing).toEqual([]);
    expect(meta.complete).toBe(true);
    expect(built.complete).toBe(true);
  });

  it("وجداول السيرفر بس (زي companies) ما بتخليش الملف ناقص", async () => {
    const built = await deviceBackupFile();
    const parsed = (await readBackupFile(built.file)) as Record<string, unknown>;
    const meta = parsed["_meta"] as { server_only?: string[] };
    expect(meta.server_only ?? []).toContain("companies");
    expect(built.complete).toBe(true);
  });

  it("والفحص السريع بيقول نفس الحاجة من غير ما يبني ملف", async () => {
    const { missing } = await deviceBackupCoverage();
    expect(missing).toEqual([]);
    delete mirror["payments"];
    const after = await deviceBackupCoverage();
    expect(after.missing).toContain("payments");
  });
});
