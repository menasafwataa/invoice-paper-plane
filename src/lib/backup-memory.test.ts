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

/** The device copy answers from the phone alone. */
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

import { deviceBackupFile, readBackupFile } from "./backup";

/** صف بطول معروف: الرقم اللي بنقيس بيه هو طول النص اللي بيتحول في المرة الواحدة. */
function row(prefix: string, i: number) {
  return { id: `${prefix}-${i}`, name: `${prefix} ${"ط".repeat(80)}`, total: i };
}

beforeEach(() => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  mirror["products"] = [row("p", 1)];
  mirror["customers"] = [row("c", 1)];
  mirror["suppliers"] = [row("s", 1)];
  mirror["invoices"] = Array.from({ length: 400 }, (_, i) => row("i", i));
  mirror["invoice_items"] = Array.from({ length: 400 }, (_, i) => row("l", i));
  mirror["payments"] = [row("pay", 1)];
  mirror["settings"] = [{ store_name: "المندوب" }];
});

/**
 * **القاعدة اللي اتكسرت** (٢٢ ديسمبر ٢٠٢٦): بناء النسخة كان بيلم كل الجداول في كائن واحد، وبعدين
 * `JSON.stringify` بيحوّله سطر واحد في الرام. على جهاز مينا ده كان ٤٩٧ ميجا وأندرويد قتل البرنامج.
 *
 * الاختبار بيقيس الطول الأكبر لأي تحويل في المرة الواحدة. لو القاعدة كلها اتحوّلت مرة واحدة، الرقم
 * ده يبقى قد القاعدة كلها — والاختبار يفشل. لو اتحوّلت جدول جدول، أكبر رقم هو أكبر جدول بس.
 */
describe("the backup never becomes one string of the whole database", () => {
  it("the biggest single conversion is one table, not every table together", async () => {
    const real = JSON.stringify;
    let biggest = 0;
    const spy = vi.spyOn(JSON, "stringify").mockImplementation(((value: unknown, ...rest: unknown[]) => {
      const out = (real as unknown as (...args: unknown[]) => string | undefined)(value, ...rest);
      if (typeof out === "string" && out.length > biggest) biggest = out.length;
      return out;
    }) as typeof JSON.stringify);
    let parsed: Record<string, unknown[]> = {};
    try {
      const { file } = await deviceBackupFile();
      parsed = (await readBackupFile(file)) as Record<string, unknown[]>;
    } finally {
      spy.mockRestore();
    }
    // الملف سليم: كل جدول وكل صف وصلوا زي ما هما.
    expect((parsed["invoices"] as unknown[]).length).toBe(400);
    expect((parsed["invoice_items"] as unknown[]).length).toBe(400);
    const everythingAtOnce = real({
      invoices: mirror["invoices"],
      invoice_items: mirror["invoice_items"],
      products: mirror["products"],
      customers: mirror["customers"],
      suppliers: mirror["suppliers"],
      payments: mirror["payments"],
    }).length;
    // أكبر تحويل واحد لازم يبقى أصغر من نص القاعدة كلها بفارق واضح.
    expect(biggest).toBeLessThan(everythingAtOnce * 0.75);
  });
});
