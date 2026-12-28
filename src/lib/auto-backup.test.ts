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

/**
 * **«صفر نداء سيرفر» يعني صفر نداء، مش صفر قراءة خاصية** (٢٩ ديسمبر ٢٠٢٦).
 *
 * الـmock القديم كان بيرمي على **أي** قراءة خاصية، فـ`supabase.auth.storageKey` — وهي خاصية محلية
 * على العميل بترجع اسم مفتاح التخزين، مش طلب شبكة — كانت بتتحسب «نداء سيرفر». والنتيجة إن التست
 * كان بيقول ٦٧ نداء والتست الأحمر بيلبّس على عيب مش موجود.
 *
 * اللي بيتقاس دلوقتي: **الطرق اللي بتنزل الشبكة فعلاً** (getSession · getUser · from · storage ·
 * rpc · functions). أي واحدة منهم بتترمي، وبتتسجل بالاسم.
 */
const serverCalls: string[] = [];
const NETWORK_METHODS = new Set(["getSession", "getUser", "setSession", "refreshSession", "signInWithPassword", "signOut", "from", "storage", "rpc", "functions", "channel"]);
vi.mock("@/integrations/supabase/client", () => {
  const auth = new Proxy(
    { storageKey: "sb-test-auth-token" },
    {
      get(target, prop) {
        const name = String(prop);
        if (name === "storageKey") return (target as { storageKey: string }).storageKey;
        if (NETWORK_METHODS.has(name)) {
          serverCalls.push(`auth.${name}`);
          throw new Error(`النسخة التلقائية ممنوع تنادي السيرفر (auth.${name})`);
        }
        return undefined;
      },
    },
  );
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      const name = String(prop);
      if (name === "auth") return auth;
      if (NETWORK_METHODS.has(name)) {
        serverCalls.push(name);
        throw new Error(`النسخة التلقائية ممنوع تنادي السيرفر (${name})`);
      }
      return undefined;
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
    /**
     * **الصنف بيتصدّر بـqty_stored** (٢٥ ديسمبر ٢٠٢٦، ومراجعة ٢٩ ديسمبر): التصدير بيثبّت الرقم المخزّن
     * في qty وqty_stored مع بعض، عشان الاسترجاع يرجّع اللي كان — صنف ٢٠ اتباع منه ٢ كان بيرجع ١٦
     * بدل ١٨ لو الملف كتب الرقم المعروض بس. الاسترجاع بيقرا qty_stored، وملف قديم مفيهوش الحقل
     * بياخد qty زي الأول (restore-local.ts:293-295). فالحقل زيادة تطبيع، مش تغيير رقم.
     */
    for (const table of ["customers", "suppliers", "invoices", "invoice_items"]) {
      expect(parsed[table], table).toEqual(mirror[table]);
    }
    /**
     * **السند في الملف بياخد رقمه** (٢٥ ديسمبر ٢٠٢٦): الرقم مش عمود في صف السند — الشاشة بتولّده من
     * assignVoucherNumbers، فالتصدير بيكتبه مع الصف بدل ما الملف يطلع بسندات بلا أرقام. زيادة
     * تطبيع: كل حقول المرآة زي ما هي.
     */
    const payInFile = (parsed["payments"] ?? []) as Array<Record<string, unknown>>;
    const payInMirror = (mirror["payments"] ?? []) as Array<Record<string, unknown>>;
    expect(payInFile).toHaveLength(payInMirror.length);
    payInMirror.forEach((row, i) => {
      const { number: _num, ...rest } = payInFile[i]!;
      expect(rest).toEqual(row);
    });
    const productsInFile = (parsed["products"] ?? []) as Array<Record<string, unknown>>;
    const productsInMirror = (mirror["products"] ?? []) as Array<Record<string, unknown>>;
    expect(productsInFile).toHaveLength(productsInMirror.length);
    productsInMirror.forEach((row, i) => {
      const storedField = productsInFile[i]!["qty_stored"];
      const { qty_stored: _omit, qty: _qty, ...rest } = productsInFile[i]!;
      // الرقم في الملف = الرقم المخزّن، ومكرر في qty_stored عشان الاسترجاع.
      expect(productsInFile[i]!["qty"]).toBe(Number(row["qty"]) || 0);
      expect(storedField).toBe(Number(row["qty"]) || 0);
      const { qty: _mirrorQty, ...mirrorRest } = row;
      expect(rest).toEqual(mirrorRest);
    });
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
    expect(shouldUploadToDrive({ connected: false, lastAt: null, now: base.now, running: false })).toBe(false);
    expect(shouldUploadToDrive({ connected: true, lastAt: null, now: base.now, running: false })).toBe(true);
    expect(shouldUploadToDrive({ connected: true, lastAt: base.now - AUTO_BACKUP_INTERVAL_MS + 60_000, now: base.now, running: false })).toBe(false);
    expect(shouldUploadToDrive({ connected: true, lastAt: base.now - AUTO_BACKUP_INTERVAL_MS - 60_000, now: base.now, running: false })).toBe(true);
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
