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

/** Any touch of the server from the device path is a failure, not a slow copy. */
const serverCalls: string[] = [];
vi.mock("@/integrations/supabase/client", () => {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      serverCalls.push(String(prop));
      throw new Error(`the device backup must not call the server (${String(prop)})`);
    },
  };
  return { supabase: new Proxy({}, handler) };
});

const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    // النسخة بتقرا بمعرّف المستخدم (٣٠٢): من غيره بتطلع فاضية.
    lastUserId: vi.fn(async () => "u1"),
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    readLinesMirror: vi.fn(async () => undefined),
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

import { deviceBackupFile, inspectBackup, readBackupFile } from "./backup";

beforeEach(() => {
  serverCalls.length = 0;
  for (const k of Object.keys(mirror)) delete mirror[k];
  mirror["products"] = [{ id: "p1", name: "صنف" }];
  mirror["customers"] = [{ id: "c1", name: "عميل" }];
  mirror["suppliers"] = [{ id: "s1", name: "مورد" }];
  mirror["invoices"] = [
    { id: "i1", number: "CS-1", total: 100 },
    { id: "i2", number: "CS-2", total: 200 },
  ];
  mirror["invoice_items"] = [
    { id: "l1", invoice_id: "i1", product_name: "صنف", qty: 1 },
    { id: "l2", invoice_id: "i2", product_name: "صنف", qty: 2 },
  ];
  mirror["payments"] = [{ id: "pay1", amount: 50 }];
  mirror["settings"] = [{ store_name: "المندوب" }];
});

describe("the backup taken from the phone alone", () => {
  it("never touches the server", async () => {
    const { file } = await deviceBackupFile();
    expect(file.name).toMatch(/\.gz$/);
    expect(serverCalls).toEqual([]);
  });

  it("carries every invoice with its lines", async () => {
    const { file } = await deviceBackupFile();
    const parsed = (await readBackupFile(file)) as Record<string, unknown[]>;
    expect((parsed["invoices"] as unknown[]).length).toBe(2);
    expect((parsed["invoice_items"] as unknown[]).length).toBe(2);
  });

  /**
   * **الناقص = جدول عليه صفوف على الجهاز ومش في الملف** (٢٤ ديسمبر ٢٠٢٦، قرار الوالد): الجدول
   * الفاضي على جهاز نضيف مش «ناقص» — وإلا النسخة تفضل تقول ناقصة للأبد ومينا يبطّل يثق فيها.
   * فجهاز فيه فواتير وبنودها وسندات وإعدادات، من غير أي كتابة معلّقة، نسخته كاملة.
   */
  it("جهاز فيه اللي عليه بس: النسخة كاملة ومفيش ناقص", async () => {
    const { complete, missing } = await deviceBackupFile();
    expect(missing).toEqual([]);
    expect(complete).toBe(true);
  });

  it("جدول ليه صفوف على الجهاز وما وصلش الملف بيتقال بالاسم", async () => {
    // الإعدادات هي الجدول اللي عليه صفوف ومش في الملف: النسخة ناقصة وبالاسم.
    delete mirror["settings"];
    const { complete, missing } = await deviceBackupFile();
    expect(complete).toBe(false);
    expect(missing).toContain("app_settings");
  });

  it("reports progress for every table it walks", async () => {
    const seen: string[] = [];
    await deviceBackupFile((p) => seen.push(`${p.table}:${p.tablesDone}/${p.tablesTotal}`));
    expect(seen.length).toBeGreaterThan(4);
    expect(seen.at(-1)).toMatch(/\/\d+$/);
  });
});
