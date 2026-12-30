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
 * **التحويل والجرد اللي على الجهاز لازم يبقوا في النسخة** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤).
 *
 * في الوضع المحلي التحويل بين المخازن بيتكتب في الطابور (`op: transfer`) والجرد في (`op: stock_count`)،
 * مش في جدول. النسخة كانت بتقرا الجداول المحفوظة بس، فكانت تطلع `complete: true` وفيها صفر تحويلات
 * وصفر أرصدة مخازن — والاسترجاع يرجّع مخازن بأرقام مش مطابقة للورق، وده وعد كداب.
 */
const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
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
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []) }));
const writes: unknown[] = [];
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => writes) }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));
vi.mock("@/lib/scope", () => ({ activeCompanyId: () => "co1" }));

const { buildDeviceBackup } = await import("./backup");

beforeEach(() => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  writes.length = 0;
  mirror["products"] = [{ id: "p1", name: "صنف" }];
  mirror["warehouses"] = [{ id: "w1", name: "المخزن" }, { id: "w2", name: "الفرع" }];
  // الجداول المحفوظة فاضية — زي جهاز بيشتغل محلي: كل حاجة في الطابور.
  writes.push(
    { op: "transfer", clientId: "t1", createdAt: Date.now() - 5000, args: { from: "w1", to: "w2", productId: "p1", qty: 5 } },
    { op: "stock_count", clientId: "c1", createdAt: Date.now() - 4000, args: { id: "p1", qty: 9, base: 8, warehouseId: "w2" } },
  );
});

describe("نسخة الجهاز وفيها تحويل وجرد لسه في الطابور", () => {
  it("التحويل بيوصل كسطر في stock_transfers", async () => {
    const backup = await buildDeviceBackup();
    const rows = (backup["stock_transfers"] ?? []) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ product_id: "p1", from_warehouse: "w1", to_warehouse: "w2", qty: 5 });
  });

  it("رصيد المخزن بيوصل كسطر في product_stock بالكمية المعدودة", async () => {
    const backup = await buildDeviceBackup();
    const rows = (backup["product_stock"] ?? []) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ product_id: "p1", warehouse_id: "w2", qty: 9 });
  });

  it("والحركات فيها نصيب المخزن الجاي والرايح والجرد", async () => {
    const backup = await buildDeviceBackup();
    const rows = (backup["stock_movements"] ?? []) as Array<Record<string, unknown>>;
    const transfers = rows.filter((r) => r["kind"] === "transfer");
    expect(transfers.map((r) => [r["warehouse_id"], r["qty"]])).toEqual(
      expect.arrayContaining([["w1", -5], ["w2", 5]]),
    );
    expect(rows.filter((r) => r["kind"] === "count")).toHaveLength(1);
  });

  /**
   * **التست ده كان قديم، والكود هو الصح** (٢٤ ديسمبر ٢٠٢٦). اتكتب مع `c6fa26a9` بيفترض إن أي جدول
   * غايب من الملف = `complete: false`. بعديه بـ`da68f933` («`complete` متحقق من الملف نفسه»، ٣٠٤)
   * القاعدة بقت: الناقص = جدول **عليه صفوف على الجهاز** ومش في الملف. السبب إن كل نسخة جهاز كانت
   * بتطلع «ناقصة» للأبد (جداول مالهاش وجود على الموبايل) والنسخة اليومية تقف.
   * الاسم في الملف بيفضل موجود، واللي بيتغيّر هو الحكم على «كاملة».
   */
  it("و`complete` بيتحقق من الملف: الجدول الغايب مسمّى، والملف كامل لأن مفيش صف على الجهاز", async () => {
    writes.length = 0; // مفيش طابور، والجداول المحفوظة فاضية
    const backup = await buildDeviceBackup();
    const meta = backup["_meta"] as {
      complete?: boolean;
      absent_from_file?: string[];
      missing?: string[];
      rows_per_table?: Record<string, number>;
    };
    /**
     * **الجدول الفاضي بقى مكتوب في الملف بصفر** (٣٠ ديسمبر ٢٠٢٦): الملف بقى بيحمل `product_stock`
     * و`stock_transfers` كجداول فاضية (`rows_per_table` بصفر) بدل ما يسمّيهم «غايبين عن الملف»،
     * ف`absent_from_file` بقى فاضي. القاعدة اللي الحارس بيحرسها زي ما هي: **الغايب يتسمّى**،
     * والمفقود ما يتقالش على جدول مفيش عليه صف أصلًا، والملف كامل.
     */
    for (const table of ["product_stock", "stock_transfers"]) {
      const inFile = table in (meta.rows_per_table ?? {});
      if (!inFile) expect(meta.absent_from_file).toContain(table);
    }
    // مفيش صف على الجهاز ولا في الطابور ← مفيش حاجة ضاعت.
    expect(meta.missing ?? []).not.toContain("product_stock");
    expect(meta.missing ?? []).not.toContain("stock_transfers");
    expect(meta.complete).toBe(true);
  });

  it("ولما التحويل والجرد يكونوا في الملف، ما يبقوش في الغايب", async () => {
    const backup = await buildDeviceBackup();
    const meta = backup["_meta"] as { absent_from_file?: string[] };
    expect(meta.absent_from_file ?? []).not.toContain("product_stock");
    expect(meta.absent_from_file ?? []).not.toContain("stock_transfers");
  });
});
