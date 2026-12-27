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
 * النسخة الاحتياطية التلقائية على الموبايل — الخطوة الأولى في خطة «البرنامج يبقى محلي بالكامل».
 *
 * كانت بتشتغل بس لما مينا يفتح شاشة النسخ الاحتياطي، والبرنامج على وشك يبقى من غير سيرفر: نسخة
 * بتتعمل «لما تفتح الشاشة» مش نسخة. المطلوب: بتشتغل لوحدها أول ما البرنامج يفتح، مرة كل يوم، من
 * غير أي نداء شبكة، وبتفتح وترجع نفس البيانات بالحرف.
 */

const serverCalls: string[] = [];
vi.mock("@/integrations/supabase/client", () => {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      serverCalls.push(String(prop));
      throw new Error(`النسخة التلقائية ممنوع تنادي السيرفر (${String(prop)})`);
    },
  };
  return { supabase: new Proxy({}, handler) };
});

const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    // الجداول اللي مش في المثال موجودة على الجهاز وفاضية: الفرق بين «الجدول مش موجود» و«الجدول فاضي».
    readOfflineEntry: vi.fn(async (key: string) => (key in mirror ? mirror[key] : [])),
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

vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));

const saved: File[] = [];
vi.mock("./backup", async (importOriginal) => {
  const real = await importOriginal<typeof import("./backup")>();
  return {
    ...real,
    saveLocalBackup: vi.fn(async (file: File) => {
      saved.push(file);
      return { id: `b${saved.length}`, name: file.name, createdTime: new Date().toISOString(), size: file.size, where: "phone" as const };
    }),
    listLocalBackups: vi.fn(async () => []),
  };
});

vi.mock("@/lib/license", () => ({ isPaid: () => true }));

const drive = { connected: false, uploads: [] as string[], lastAt: null as number | null };
vi.mock("./drive", () => ({
  driveStatus: vi.fn(async () => ({ connected: drive.connected, email: drive.connected ? "mena@example.com" : "" })),
  uploadToDrive: vi.fn(async (file: File) => {
    drive.uploads.push(file.name);
    return { id: "f1", name: file.name, size: file.size };
  }),
}));

import {
  AUTO_BACKUP_INTERVAL_MS,
  lastDriveUploadAt,
  shouldUploadToDrive,
  autoBackupEnabled,
  lastAutoBackupAt,
  runAutoBackup,
  setAutoBackupEnabled,
  shouldRunAutoBackup,
} from "./auto-backup";
import { inspectBackup, readBackupFile } from "./backup";

const fillMirror = () => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  mirror["products"] = [{ id: "p1", name: "صنف", sale_price: 25 }];
  mirror["customers"] = [{ id: "c1", name: "عميل", opening_balance: 500 }];
  mirror["suppliers"] = [{ id: "s1", name: "مورد" }];
  mirror["invoices"] = [
    { id: "i1", number: "CS-1", total: 100, paid_amount: 40 },
    { id: "i2", number: "CS-2", total: 200, paid_amount: 0 },
  ];
  mirror["invoice_items"] = [
    { id: "l1", invoice_id: "i1", product_name: "صنف", qty: 1 },
    { id: "l2", invoice_id: "i2", product_name: "صنف", qty: 2 },
  ];
  mirror["payments"] = [{ id: "pay1", amount: 50, party_type: "customer" }];
  mirror["settings"] = [{ store_name: "المندوب" }];
};

beforeEach(() => {
  localStorage.clear();
  serverCalls.length = 0;
  saved.length = 0;
  drive.connected = false;
  drive.uploads.length = 0;
  fillMirror();
});

describe("إمتى بتشتغل النسخة التلقائية", () => {
  const base = { enabled: true, paid: true, lastAt: null as number | null, now: 1_000_000_000, running: false };

  it("مقفولة أو مش مفعّلة: ما بتشتغلش", () => {
    expect(shouldRunAutoBackup({ ...base, enabled: false })).toBe(false);
    expect(shouldRunAutoBackup({ ...base, paid: false })).toBe(false);
  });

  it("أول مرة: بتشتغل. وقبل ٢٤ ساعة: لأ. وبعدها: بتشتغل", () => {
    expect(shouldRunAutoBackup(base)).toBe(true);
    expect(shouldRunAutoBackup({ ...base, lastAt: base.now - AUTO_BACKUP_INTERVAL_MS + 60_000 })).toBe(false);
    expect(shouldRunAutoBackup({ ...base, lastAt: base.now - AUTO_BACKUP_INTERVAL_MS - 60_000 })).toBe(true);
  });

  it("وهي شغالة ما بتتكررش", () => {
    expect(shouldRunAutoBackup({ ...base, running: true })).toBe(false);
  });
});

describe("التشغيل والملف", () => {
  it("بتحفظ نسخة على الجهاز وتسجّل وقتها، من غير أي نداء سيرفر", async () => {
    setAutoBackupEnabled("u1", true);
    const r = await runAutoBackup("u1");
    expect(r.ran).toBe(true);
    expect(r.complete).toBe(true);
    expect(saved).toHaveLength(1);
    expect(lastAutoBackupAt("u1")).toBeGreaterThan(0);
    expect(serverCalls).toEqual([]);
  });

  it("نفس اليوم: ما بتعملش نسخة تانية", async () => {
    setAutoBackupEnabled("u1", true);
    await runAutoBackup("u1");
    const again = await runAutoBackup("u1");
    expect(again.ran).toBe(false);
    expect(again.reason).toBe("recent");
    expect(saved).toHaveLength(1);
  });

  it("الملف بيتفتح ويرجع نفس البيانات بالحرف", async () => {
    setAutoBackupEnabled("u1", true);
    const r = await runAutoBackup("u1");
    const parsed = (await readBackupFile(saved[0]!)) as Record<string, unknown>;
    // كل جدول رجع زي ما كان في الجهاز، صف صف.
    for (const table of ["products", "customers", "suppliers", "invoices", "invoice_items", "payments"]) {
      expect(parsed[table], table).toEqual(mirror[table]);
    }
    const info = inspectBackup(parsed);
    expect(info.tables.find((t) => t.table === "invoices")?.rows).toBe(2);
    expect(info.tables.find((t) => t.table === "payments")?.rows).toBe(1);
    expect(info.complete).toBe(true);
    expect(r.bytes).toBeGreaterThan(0);
  });
});

describe("النسخة اللي تطلع بره الموبايل (درايف)", () => {
  const base = { connected: true, lastAt: null as number | null, now: 2_000_000_000, running: false };

  it("مش متصل: ما بترفعش. متصل وأول مرة: بترفع. وقبل ٢٤ ساعة: لأ", () => {
    expect(shouldUploadToDrive({ ...base, paid: true, connected: false })).toBe(false);
    expect(shouldUploadToDrive({ ...base, paid: true })).toBe(true);
    expect(shouldUploadToDrive({ ...base, paid: true, lastAt: base.now - AUTO_BACKUP_INTERVAL_MS + 60_000 })).toBe(false);
    expect(shouldUploadToDrive({ ...base, paid: true, lastAt: base.now - AUTO_BACKUP_INTERVAL_MS - 60_000 })).toBe(true);
  });

  it("لما درايف متصل: النسخة اليومية بتترفع مرة واحدة ووقتها بيتسجّل", async () => {
    drive.connected = true;
    const r = await runAutoBackup("u1");
    expect(r.ran).toBe(true);
    expect(r.drive?.uploaded).toBe(true);
    expect(drive.uploads).toHaveLength(1);
    expect(lastDriveUploadAt("u1")).toBeGreaterThan(0);
    // ومحاولة تانية في نفس اليوم ما بترفعش تاني.
    await runAutoBackup("u1");
    expect(drive.uploads).toHaveLength(1);
  });

  it("ودرايف مش متصل: النسخة على الجهاز بتتعمل، والرفع ما بيحصلش", async () => {
    const r = await runAutoBackup("u1");
    expect(r.ran).toBe(true);
    expect(r.drive?.uploaded).toBe(false);
    expect(drive.uploads).toHaveLength(0);
  });
});
