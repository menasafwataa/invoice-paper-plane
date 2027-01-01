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
 * **دورة كاملة بالحرف: كل رقم في الملف = كل رقم على الجهاز** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الشكوى: النسخة مش شايلة كل حاجة — حركات المخزون (٣٠٤ صف) وبنود الفواتير والرصيد — والاسترجاع
 * يقول «تم» وهو ناقص.
 *
 * التست ده بيبني بيانات فيها: فواتير ببنودها، ٣٠٤ حركة مخزون، سندات، وأرصدة مخازن؛ بيصدّرها؛
 * بيسترجعها على مخزن نضيف؛ وبعدين **يقارن كل رقم بالحرف**: كمية كل صنف، كل حركة، مبلغ كل سند،
 * كل بند. أي فرق يفشل التست.
 *
 * وتست تاني بيقيس اللي الشكوى التانية بتقوله: لو جدول في الملف ما نزلش، الاسترجاع يقول اسمه وعدده
 * بدل «تم».
 */
const mirror: Record<string, unknown> = {};
/** مفاتيح بترمي في الكتابة — بنستخدمها عشان نكسر جدول واحد ونشوف التقرير. */
const failWrites = new Set<string>();
vi.mock("@/lib/offline-cache", async (importOriginal) => {
  /**
   * **بقية الوحدة الحقيقية** (٢٩ ديسمبر ٢٠٢٦): الموك كان بيعرّف ٦ دوال بس، وكل دالة جديدة تتضاف في
   * `offline-cache` كانت بتفشّل الملف كله بـ«No export defined on the mock» — والملف مش في بوابة
   * البناء، فما حدش لاحظ. بناخد الحقيقي ونستبدل التخزين لوحده.
   */
  const actual = await importOriginal<typeof import("@/lib/offline-cache")>();
  return {
    ...actual,
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntry: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      if (failWrites.has(key)) throw new Error("storage full");
      mirror[key] = entry.data;
    }),
    writeOfflineEntryOnly: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      if (failWrites.has(key)) throw new Error("storage full");
      mirror[key] = entry.data;
    }),
    readOfflineEntryAnyName: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntryAnyName: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      if (failWrites.has(key)) throw new Error("storage full");
      mirror[key] = entry.data;
    }),
    readLinesMirror: vi.fn(async () => undefined),
    removeOfflineEntry: vi.fn(async (_userId: string, key: string) => {
      delete mirror[key];
    }),
    lastUserId: vi.fn(async () => "u1"),
  };
});
vi.mock("@/lib/offline-queue", () => ({
  readQueue: vi.fn(() => []),
  writeQueueRows: vi.fn(),
}));
vi.mock("@/lib/write-queue", () => ({
  readWrites: vi.fn(() => []),
  writeQueuedRows: vi.fn(),
}));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));
vi.mock("@/lib/scope", () => ({ activeCompanyId: () => "co1", cacheScope: () => "co1:br1:u1" }));
vi.mock("@/lib/stock-count-times", () => ({ countTimesOf: () => new Map() }));

const { buildDeviceBackup, DEVICE_COPIES } = await import("./backup");
const { restoreToDevice } = await import("./restore-local");
const { backupNumbers } = await import("./backup-numbers");

const MOVEMENTS = 304;
const PRODUCTS = [
  { id: "p1", name: "بطاطس", qty: 57, cost_price: 4, sale_price: 7, created_at: "2026-12-01T09:00:00+02:00" },
  { id: "p2", name: "طماطم", qty: 12, cost_price: 6, sale_price: 9, created_at: "2026-12-01T09:00:00+02:00" },
  { id: "p3", name: "بصل", qty: 3, cost_price: 5, sale_price: 8, created_at: "2026-12-01T09:00:00+02:00" },
];
const INVOICES = [
  { id: "i1", invoice_type: "cash_sale", number: "00001", total: 100, paid_amount: 100, created_at: "2026-12-20T10:00:00+02:00" },
  { id: "i2", invoice_type: "credit_sale", number: "00002", total: 250, paid_amount: 0, created_at: "2026-12-21T11:00:00+02:00" },
  { id: "i3", invoice_type: "purchase", number: "00003", total: 60, paid_amount: 60, created_at: "2026-12-22T12:00:00+02:00" },
];
const ITEMS = [
  { id: "l1", invoice_id: "i1", product_id: "p1", qty: 2, price: 7, total: 14, unit_factor: 1, unit_cost: 4 },
  { id: "l2", invoice_id: "i1", product_id: "p2", qty: 1, price: 9, total: 9, unit_factor: 1, unit_cost: 6 },
  { id: "l3", invoice_id: "i2", product_id: "p1", qty: 5, price: 7, total: 35, unit_factor: 1, unit_cost: 4 },
  { id: "l4", invoice_id: "i3", product_id: "p3", qty: 10, price: 6, total: 60, unit_factor: 1, unit_cost: 6 },
];
const PAYMENTS = [
  { id: "pay1", party_type: "customer", party_id: "c1", amount: 100, direction: "in", method: "cash", created_at: "2026-12-20T10:05:00+02:00" },
  { id: "pay2", party_type: "customer", party_id: "c1", amount: 40.5, direction: "in", method: "instapay", created_at: "2026-12-21T10:05:00+02:00" },
];
const STOCK = [
  { product_id: "p1", warehouse_id: "w1", qty: 57 },
  { product_id: "p2", warehouse_id: "w1", qty: 12 },
  { product_id: "p3", warehouse_id: "w1", qty: 3 },
];
/** ٣٠٤ حركة، كل واحدة بكمية واتجاه مختلفين — عشان أي صف ضايع يبان في المجموع. */
const MOVES = Array.from({ length: MOVEMENTS }, (_, i) => ({
  id: `m${i}`,
  product_id: PRODUCTS[i % 3]!.id,
  qty: i % 2 === 0 ? -(i + 1) : i + 1,
  kind: i % 2 === 0 ? "invoice" : "invoice",
  reference: INVOICES[i % 3]!.number,
  created_at: `2026-12-${String(2 + (i % 20)).padStart(2, "0")}T09:00:00+02:00`,
}));

const seed = () => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  for (const t of Object.keys(DEVICE_COPIES)) mirror[t] = [];
  mirror["products"] = PRODUCTS.map((p) => ({ ...p }));
  mirror["invoices"] = INVOICES.map((i) => ({ ...i }));
  mirror["invoice_items"] = ITEMS.map((l) => ({ ...l }));
  mirror["customers"] = [{ id: "c1", name: "عميل", opening_balance: 500 }];
  mirror["suppliers"] = [{ id: "s1", name: "مورد", opening_balance: 0 }];
  mirror["payments"] = PAYMENTS.map((p) => ({ ...p }));
  mirror["expenses"] = [{ id: "e1", description: "نقل", amount: 25 }];
  mirror["product_stock"] = STOCK.map((r) => ({ ...r }));
  mirror["stock_movements"] = MOVES.map((r) => ({ ...r }));
  mirror["settings:none"] = { company_name: "شركة", paper: "80" };
  failWrites.clear();
};

const emptyStore = () => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  for (const t of Object.keys(DEVICE_COPIES)) mirror[t] = [];
};

describe("نسخة كاملة: تصدير ← استرجاع ← مقارنة كل رقم", () => {
  beforeEach(seed);

  it("الملف شايل ٣٠٤ حركة وكل بنود الفواتير والسندات والأرصدة", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    const meta = file["_meta"] as Record<string, unknown>;
    expect(meta["complete"]).toBe(true);
    expect((file["stock_movements"] as unknown[]).length).toBe(MOVEMENTS);
    expect((file["invoice_items"] as unknown[]).length).toBe(ITEMS.length);
    expect((file["payments"] as unknown[]).length).toBe(PAYMENTS.length);
    expect((file["product_stock"] as unknown[]).length).toBe(STOCK.length);
    expect(meta["items_expected"]).toBe(ITEMS.length);
  });

  it("الاسترجاع بيرجّع نفس الأرقام بالحرف — وكل حركة وكل بند وكل مبلغ", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    emptyStore();
    const r = await restoreToDevice(file, { userId: "u1" });

    // التشخيص الأول: لو الفحص فشل، الرسالة بتقول السبب بالاسم والعدد مش `false`.
    expect({
      verified: r.verified,
      missing: r.missing,
      notLanded: r.notLanded,
      failed: r.failed,
      cleaned: r.cleaned,
      diffs: r.diffs,
    }).toEqual({ verified: true, missing: [], notLanded: [], failed: [], cleaned: {}, diffs: [] });

    // الأصناف: كل كمية وكل سعر.
    const products = mirror["products"] as Array<Record<string, unknown>>;
    expect(products.length).toBe(PRODUCTS.length);
    for (const want of PRODUCTS) {
      const got = products.find((p) => p["id"] === want.id);
      expect(got?.["qty"]).toBe(want.qty);
      expect(got?.["cost_price"]).toBe(want.cost_price);
      expect(got?.["sale_price"]).toBe(want.sale_price);
    }

    // البنود: صف صف، بالكمية والسعر والتكلفة.
    const items = mirror["invoice_items"] as Array<Record<string, unknown>>;
    expect(items.length).toBe(ITEMS.length);
    for (const want of ITEMS) {
      const got = items.find((l) => l["id"] === want.id);
      expect(got?.["invoice_id"]).toBe(want.invoice_id);
      expect(got?.["qty"]).toBe(want.qty);
      expect(got?.["price"]).toBe(want.price);
      expect(got?.["unit_cost"]).toBe(want.unit_cost);
    }

    // الحركات: العدد، وكل كمية، والمجموع.
    const moves = mirror["stock_movements"] as Array<Record<string, unknown>>;
    expect(moves.length).toBe(MOVEMENTS);
    for (const want of MOVES) {
      const got = moves.find((m) => m["id"] === want.id);
      expect(got?.["qty"]).toBe(want.qty);
      expect(got?.["product_id"]).toBe(want.product_id);
    }
    const sumOf = (rows: Array<Record<string, unknown>>) => rows.reduce((s, m) => s + Number(m["qty"] ?? 0), 0);
    expect(sumOf(moves)).toBe(sumOf(MOVES));

    // السندات: كل مبلغ بالحرف.
    const payments = mirror["payments"] as Array<Record<string, unknown>>;
    expect(payments.length).toBe(PAYMENTS.length);
    for (const want of PAYMENTS) {
      const got = payments.find((p) => p["id"] === want.id);
      expect(got?.["amount"]).toBe(want.amount);
      expect(got?.["method"]).toBe(want.method);
    }

    // أرصدة المخازن.
    const stock = mirror["product_stock"] as Array<Record<string, unknown>>;
    expect(stock.length).toBe(STOCK.length);
    for (const want of STOCK) {
      const got = stock.find((s) => s["product_id"] === want.product_id && s["warehouse_id"] === want.warehouse_id);
      expect(got?.["qty"]).toBe(want.qty);
    }
  });

  it("أرقام الملف = أرقام الجهاز، ومجموع الحركات داخل فيها", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    emptyStore();
    const r = await restoreToDevice(file, { userId: "u1" });
    const fileNumbers = backupNumbers(file);
    // **الحركة بتتجمّع من `qty`** — قبل الإصلاح كان العمود المطلوب `delta`، فالمجموع صفر على الطرفين
    // وملف ضيّع الحركات كان بيعدّي.
    expect(fileNumbers.money["stock_movements.qty"]).toBe(
      MOVES.reduce((s, m) => s + m.qty, 0),
    );
    expect(r.deviceNumbers.money["stock_movements.qty"]).toBe(fileNumbers.money["stock_movements.qty"]);
    expect(r.deviceNumbers.money["payments.amount"]).toBe(140.5);
    expect(r.deviceNumbers.money["products.qty"]).toBe(72);
  });
});

describe("التقرير بيقول اللي مانزلش بدل «تم»", () => {
  beforeEach(seed);

  it("جدول في الملف والكتابة فيه فشلت: اسمه وعدده في التقرير، والحكم مش «تم»", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    emptyStore();
    // مرآة السندات مقفولة: ٢ سند في الملف، صفر على الجهاز.
    failWrites.add("payments");
    const r = await restoreToDevice(file, { userId: "u1" });
    expect(r.failed).toEqual([{ table: "payments", rows: PAYMENTS.length }]);
    expect(r.verified).toBe(false);
    expect(r.complete).toBe(false);
  });

  it("جدول اتخطى في السكوت ما يعديش: notLanded فيه العدد", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    emptyStore();
    // ملف فيه جدول مش في DEVICE_COPIES ومش مكتوب — بيتكتب بمفتاحه، فبنمنع كتابته.
    failWrites.add("cheques");
    (file as Record<string, unknown>)["cheques"] = [{ id: "ch1", amount: 1000, due_date: "2027-01-01" }];
    const r = await restoreToDevice(file, { userId: "u1" });
    const gap = [...r.notLanded, ...r.failed].find((g) => g.table === "cheques");
    expect(gap?.rows).toBe(1);
    expect(r.verified).toBe(false);
  });
});

/**
 * **الـ١٢ جدول اللي مراجع الفلوس قال إن الملف مش شايلهم** (٢٧ ديسمبر ٢٠٢٦).
 *
 * كتابة `[]` بتخلّي الملف «مش ناقص»، لكن لو التصدير مش عارف يقرا الجدول من الجهاز، القايمة الفاضية
 * بتكدب: الجهاز فيه صف والملف يقول صفر — وده أسوأ من «ناقص»، لأن اللي يسترجع ياخد صفر وهو مطمن.
 * التست ده بيحط صف في كل واحد منهم، بيصدّر، بيسترجع، وبيقارن الصف بالحرف.
 */
const TWELVE = {
  expenses: [{ id: "e1", description: "نقل", category: "مواصلات", amount: 25, created_at: "2026-12-10T09:00:00+02:00" }],
  cheques: [{ id: "ch1", party_name: "عميل", amount: 1000, due_date: "2027-01-01", created_at: "2026-12-10T09:00:00+02:00" }],
  quotations: [{ id: "q1", number: "Q-1", party_name: "عميل", total: 500, discount: 0, created_at: "2026-12-11T09:00:00+02:00" }],
  customer_visits: [{ id: "v1", customer_id: "c1", customer_name: "عميل", note: "زيارة", visited_at: "2026-12-12T09:00:00+02:00" }],
  price_lists: [{ id: "pl1", name: "قايمة الجملة", is_default: false, created_at: "2026-12-09T09:00:00+02:00" }],
  price_list_prices: [{ id: "plp1", list_id: "pl1", product_id: "p1", price: 9, created_at: "2026-12-09T09:00:00+02:00" }],
  rep_advances: [{ id: "ra1", rep_id: "u2", amount: 300, notes: "عهدة", created_at: "2026-12-13T09:00:00+02:00" }],
  promotions: [{ id: "pr1", name: "عرض الشتاء", discount: 10, created_at: "2026-12-14T09:00:00+02:00" }],
  warehouses: [{ id: "w1", name: "المخزن الرئيسي", kind: "main", created_at: "2026-12-01T09:00:00+02:00" }],
  product_stock: [{ product_id: "p1", warehouse_id: "w1", qty: 5 }],
  stock_transfers: [{ id: "t1", product_id: "p1", from_warehouse: "w1", to_warehouse: "w2", qty: 2, created_at: "2026-12-15T09:00:00+02:00" }],
} as const;

const SETTINGS_ROW = { company_name: "شركة مينا", paper: "80", footer: "شكرًا" };

/** مكان كل جدول في مرآة الجهاز — نفس مفاتيح `DEVICE_COPIES`. */
const DEVICE_KEY: Record<string, string> = {
  expenses: "expenses",
  cheques: "cheques",
  quotations: "quotations",
  customer_visits: "visits",
  price_lists: "price_lists",
  price_list_prices: "price_list_prices",
  rep_advances: "advances",
  promotions: "promotions",
  warehouses: "warehouses",
  product_stock: "product_stock",
  stock_transfers: "stock_transfers",
};

describe("الـ١٢ جدول: صف على الجهاز ← الملف ← الجهاز تاني", () => {
  beforeEach(() => {
    seed();
    for (const [table, rows] of Object.entries(TWELVE)) mirror[DEVICE_KEY[table]!] = rows.map((r) => ({ ...r }));
    mirror["settings:none"] = { ...SETTINGS_ROW };
    mirror["settings:co1"] = { ...SETTINGS_ROW };
  });

  it("كل صف في الملف، ومفيش جدول اتكتب فاضي وهو فيه بيانات", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    for (const table of Object.keys(TWELVE)) {
      const rows = (file[table] ?? []) as unknown[];
      expect({ table, rows: rows.length }).toEqual({ table, rows: 1 });
    }
    expect((file["app_settings"] as unknown[]).length).toBe(1);
    const meta = file["_meta"] as Record<string, unknown>;
    expect(meta["complete"]).toBe(true);
    expect(meta["missing"]).toEqual([]);
  });

  it("الاسترجاع بيرجّع كل صف بالحرف", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    emptyStore();
    const r = await restoreToDevice(file, { userId: "u1" });
    expect({ missing: r.missing, notLanded: r.notLanded, failed: r.failed, diffs: r.diffs }).toEqual({
      missing: [],
      notLanded: [],
      failed: [],
      diffs: [],
    });
    for (const [table, rows] of Object.entries(TWELVE)) {
      const back = (mirror[DEVICE_KEY[table]!] ?? []) as Array<Record<string, unknown>>;
      expect({ table, rows: back.length }).toEqual({ table, rows: 1 });
      for (const [field, value] of Object.entries(rows[0] as Record<string, unknown>)) {
        expect({ table, field, value: back[0]?.[field] }).toEqual({ table, field, value });
      }
    }
    const settings = mirror["settings"] as Record<string, unknown>;
    for (const [field, value] of Object.entries(SETTINGS_ROW)) {
      expect({ field, value: settings?.[field] }).toEqual({ field, value });
    }
  });
});

/**
 * **اسم المحل ورقم التليفون** (٢٧ ديسمبر ٢٠٢٦): مكانهم `first-open-v1:<user>` في `localStorage`،
 * وما كانوش في النسخة ولا في الاسترجاع. اللي يعمل إزالة وتثبيت كان يرجع له البرنامج يسأله تاني،
 * والاسم والرقم هما اللي بيطلعوا على كل فاتورة وسند.
 */
describe("اسم المحل ورقمه بعد إزالة وتثبيت", () => {
  const KEY = "first-open-v1:u1";
  const IDENTITY = { name: "محل السلام", phone: "01012345678", at: "2026-12-20T10:00:00.000Z" };

  it("بيرجعوا بالحرف بعد ما التخزين يتمسح", async () => {
    seed();
    localStorage.setItem(KEY, JSON.stringify(IDENTITY));

    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    const rows = (file["first_open"] ?? []) as Array<Record<string, unknown>>;
    expect(rows.length).toBe(1);
    expect(rows[0]?.["name"]).toBe(IDENTITY.name);
    expect(rows[0]?.["phone"]).toBe(IDENTITY.phone);

    // إزالة وتثبيت: التخزين والمخزن الاتنين اتمسحوا.
    localStorage.clear();
    emptyStore();
    expect(localStorage.getItem(KEY)).toBeNull();

    const r = await restoreToDevice(file, { userId: "u1" });
    const back = JSON.parse(localStorage.getItem(KEY) ?? "null") as typeof IDENTITY | null;
    expect(back?.name).toBe(IDENTITY.name);
    expect(back?.phone).toBe(IDENTITY.phone);
    expect(r.missing).toEqual([]);
    expect(r.notLanded).toEqual([]);
  });

  it("اسم على الجهاز والملف مش شايله = ناقص، مش صفر", async () => {
    seed();
    localStorage.setItem(KEY, JSON.stringify(IDENTITY));
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    delete file["first_open"];
    localStorage.clear();
    emptyStore();
    // الجهاز عليه اسم تاني (مش اللي في الملف): الاسترجاع لازم يقول إن الملف مش شايله.
    localStorage.setItem(KEY, JSON.stringify({ ...IDENTITY, name: "محل تاني" }));
    const r = await restoreToDevice(file, { userId: "u1" });
    expect(r.missing).toContain("first_open");
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null").name).toBe("محل تاني");
  });
});
