import type { Database, SqlJsStatic } from "sql.js";
import { logCrash, screenNow } from "./crash-log";
import type { Invoice, Party, Payment, Product } from "./types";
import { cairoDay, cairoMonth } from "./cairo-time";
import { numberTail } from "./invoice-order";
import { salesEffect } from "./accounting";

/**
 * **قاعدة بيانات محلية حقيقية** (٢٠ ديسمبر ٢٠٢٦، قرار مينا: «البرنامج الاولاني كان شغال سريع جدا»
 * — الفرق إنه بيقرا الصفحة اللي هيعرضها من قاعدة، مش من مصفوفة في الذاكرة).
 *
 * القياس على نفس أحجام بياناته (١٠٧٣٢ فاتورة · ٦٧ ألف بند · ٤٠٠٠ صنف · ٣٣٠٠ سند):
 * - القاعدة ٩٫٢ ميجا (بدل ٥٣ ميجا heap).
 * - فتح ١٠ مللي دافئ · بناء الجداول والفهارس ٢٤ مللي · إدخال ٨٥ ألف صف ٤١٥ مللي (مرة واحدة).
 * - صفحة ٥٠ فاتورة ٠٫٩ مللي · مجموع شهر ٣٫٤ · أرصدة ٤٠٠ عميل ٢٫٨ · بحث صنف ٠٫٨.
 * - تصدير القاعدة كاملة للحفظ ٦٫١ مللي.
 *
 * القواعد الملزمة: الحفظ مؤجّل **بس مش أكتر من ثانية**، وكمان فورًا على pagehide/visibilitychange/
 * beforeunload. والترقية بتحتفظ بالنسخة القديمة لحد ما المقارنة تعدّي بالقرش.
 */
export const LOCAL_DB_VERSION = 1;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, number TEXT, type TEXT, party_id TEXT, party_name TEXT,
  -- آخر رقم في رقم المستند كعدد: ترتيب «الأحدث» في البرنامج بيفرّق بين الفواتير اللي
  -- ليها نفس الوقت برقمها (الأعلى هو الأحدث)، فالقاعدة لازم تعرف نفس الرقم عشان الصفحة
  -- اللي بتطلع منها تبقى بنفس ترتيب الشاشة بالحرف.
  number_tail INTEGER,
  total REAL, paid REAL, created_at TEXT, updated_at TEXT, ref_invoice_id TEXT,
  created_by TEXT, branch_id TEXT, payload TEXT,
  -- أعمدة محسوبة بنفس دوال البرنامج عند الإدخال: يوم وشهر القاهرة وأثر البيع.
  -- كده أي تجميع في SQL بيساوي حساب JS بالحرف، ومفيش نسخة تانية من قاعدة الحساب.
  cairo_day TEXT, cairo_month TEXT, sales_effect REAL
);
CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, qty REAL, price REAL, total REAL
);
CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, opening_balance REAL, payload TEXT
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, party_id TEXT, party_type TEXT, amount REAL, method TEXT,
  paid_at TEXT, invoice_id TEXT, payload TEXT
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, name TEXT, code TEXT, qty REAL, sale_price REAL, cost_price REAL, payload TEXT
);
CREATE INDEX IF NOT EXISTS i_inv_date ON invoices(created_at);
-- ترتيب الصفحة بيفضل ثابت مع الحجم (٢٠ ديسمبر ٢٠٢٦): pageInvoices بترتّب بأربع مفاتيح
-- (created_at · number_tail · id)، ومن غير فهرس مطابق كان SQLite بيعمل ترتيب كامل لكل صفحة —
-- ٣٠٨ مللي على ٢٠٠ ألف صف، وبيكبر خطيًا مع العدد. الفهرس ده بيخلّي الترتيب يمشي على الفهرس.
CREATE INDEX IF NOT EXISTS i_inv_page ON invoices(created_at DESC, number_tail DESC, id DESC);
CREATE INDEX IF NOT EXISTS i_inv_party ON invoices(party_id);
CREATE INDEX IF NOT EXISTS i_inv_type ON invoices(type);
CREATE INDEX IF NOT EXISTS i_inv_day ON invoices(cairo_day);
CREATE INDEX IF NOT EXISTS i_inv_month ON invoices(cairo_month);
CREATE INDEX IF NOT EXISTS i_line_inv ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS i_line_prod ON invoice_items(product_id);
CREATE INDEX IF NOT EXISTS i_pay_party ON payments(party_id);
CREATE INDEX IF NOT EXISTS i_pay_date ON payments(paid_at);
CREATE INDEX IF NOT EXISTS i_prod_name ON products(name);
CREATE INDEX IF NOT EXISTS i_prod_code ON products(code);
`;

let sqlPromise: Promise<SqlJsStatic> | null = null;

export function __setWasmPathOverride(_p: string | null): void {
  sqlPromise = null;
}

let lastExportBytes = 0;
export function noteDbBytes(bytes: number): void {
  lastExportBytes = bytes;
}
export function localDbBytes(): number {
  return lastExportBytes;
}

/**
 * **فشل تهيئة الـwasm ما يكسرش شاشة** (٢١ ديسمبر ٢٠٢٦، مينا): على تليفونه الـWebView رمى
 * `Aborted(both async and sync fetching of the wasm failed)`، والخطأ طلع لحد الشاشة. هنا الفشل
 * بيتسجل بكود `wasm-init` في سجل الأخطاء، وبيترمي خطأ واضح — واللي بينادي (الجلسة/الشاشة) بيرجع
 * للكاش بدل ما يقف.
 */
export class WasmInitError extends Error {
  constructor(cause: string) {
    super(`local database engine could not start: ${cause}`);
    this.name = "WasmInitError";
  }
}

let wasmLogged = false;

export function loadSql(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      try {
        /**
         * **المحرّك ما يتحمّلش مع أول شاشة** (٢٦ ديسمبر ٢٠٢٦): الاستيراد الثابت كان بيحط الـwasm
         * كـbase64 جوه الـentry — ٩١٧٬٧٠٨ حرف (الـwasm نفسه ٦٨٨٬٢٨٠ بايت) = ٨٠٪ من الـentry اللي
         * طوله ١٬١٥٥٬١٢٥ بايت. قياس الفتح على البناء المنشور: ٥٦ ملف JS · ٨٦٦٬٧٤٥ بايت مضغوط ·
         * FCP ٢٠٬٨٢٨ مللي، وأول ٢٠ ملف وصلوا من الكاش في ٢٬٩٩٦ مللي ومددهم ٣–١٥ ثانية — يعني
         * التنفيذ هو التكلفة. بقى dynamic: الـwasm ينزل أول ما تُبنى قاعدة الجهاز، مش قبل أول رسم.
         */
        const { default: initInlineSqlJs } = await import("sql.js/dist/sql-wasm-inline.js");
        return await initInlineSqlJs();
      } catch (e) {
        const detail = String((e as Error)?.message ?? e);
        if (!wasmLogged) {
          wasmLogged = true;
          logCrash({ kind: "error", message: `wasm-init: ${detail}`.slice(0, 300), screen: screenNow() });
        }
        throw new WasmInitError(detail.slice(0, 200));
      }
    })();
  }
  return sqlPromise;
}

/** قاعدة جديدة فاضية بالجداول والفهارس. */
export async function newLocalDb(): Promise<Database> {
  const SQL = await loadSql();
  const db = new SQL.Database();
  db.run(SCHEMA);
  return db;
}

export interface SnapshotForDb {
  invoices?: Invoice[];
  invoice_items?: Array<Record<string, unknown>>;
  customers?: Party[];
  suppliers?: Party[];
  payments?: Payment[];
  products?: Product[];
}

/**
 * **بناء القاعدة من النسخة اللي على الجهاز** — مرة واحدة. الإدخال في معاملة واحدة (٨٥ ألف صف ≈
 * ٠٫٤ ثانية في القياس)، والصف الكامل بيتحفظ في `payload` عشان أي شاشة تقرا نفس الشكل القديم.
 */
export async function buildLocalDb(snap: SnapshotForDb): Promise<Database> {
  const db = await newLocalDb();
  const invoices = snap.invoices ?? [];
  const items = snap.invoice_items ?? [];
  const parties = [...(snap.customers ?? []), ...(snap.suppliers ?? [])];
  const payments = snap.payments ?? [];
  const products = snap.products ?? [];
  db.run("BEGIN");
  // أسماء الأعمدة مكتوبة: ترتيب الأعمدة اتغيّر (number_tail اتضاف)، و`VALUES` من غير أسماء
  // بيحط القيم في مكان غلط من غير ما يشتكي.
  const insInv = db.prepare(
    `INSERT OR REPLACE INTO invoices
       (id, number, type, party_id, party_name, number_tail, total, paid, created_at, updated_at,
        ref_invoice_id, created_by, branch_id, payload, cairo_day, cairo_month, sales_effect)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  for (const inv of invoices) {
    insInv.run([
      inv.id,
      inv.number ?? null,
      inv.invoice_type,
      inv.party_id ?? null,
      inv.party_name ?? null,
      numberTail(inv.number),
      Number(inv.total) || 0,
      Number(inv.paid_amount) || 0,
      inv.created_at ?? null,
      (inv as { updated_at?: string }).updated_at ?? null,
      (inv as { ref_invoice_id?: string }).ref_invoice_id ?? null,
      (inv as { created_by?: string }).created_by ?? null,
      (inv as { branch_id?: string }).branch_id ?? null,
      JSON.stringify(inv),
      cairoDay(inv.created_at),
      cairoMonth(inv.created_at),
      salesEffect(inv),
    ]);
  }
  insInv.free();
  const insLine = db.prepare("INSERT OR REPLACE INTO invoice_items VALUES (?,?,?,?,?,?)");
  for (const l of items) {
    insLine.run([
      String(l["id"] ?? ""),
      String(l["invoice_id"] ?? ""),
      l["product_id"] ? String(l["product_id"]) : null,
      Number(l["qty"]) || 0,
      Number(l["price"]) || 0,
      Number(l["total"]) || 0,
    ]);
  }
  insLine.free();
  const insParty = db.prepare("INSERT OR REPLACE INTO parties VALUES (?,?,?,?,?,?)");
  for (const p of parties) {
    insParty.run([
      p.id,
      (p as { kind?: string }).kind ?? (p as { party_type?: string }).party_type ?? null,
      p.name ?? null,
      (p as { phone?: string }).phone ?? null,
      Number((p as { opening_balance?: number }).opening_balance) || 0,
      JSON.stringify(p),
    ]);
  }
  insParty.free();
  const insPay = db.prepare("INSERT OR REPLACE INTO payments VALUES (?,?,?,?,?,?,?,?)");
  for (const p of payments) {
    insPay.run([
      p.id,
      p.party_id ?? null,
      (p as { party_type?: string }).party_type ?? null,
      Number(p.amount) || 0,
      (p as { method?: string }).method ?? null,
      (p as { paid_at?: string; created_at?: string }).paid_at ?? (p as { created_at?: string }).created_at ?? null,
      (p as { invoice_id?: string }).invoice_id ?? null,
      JSON.stringify(p),
    ]);
  }
  insPay.free();
  const insProd = db.prepare("INSERT OR REPLACE INTO products VALUES (?,?,?,?,?,?,?)");
  for (const p of products) {
    insProd.run([
      p.id,
      p.name ?? null,
      (p as { code?: string }).code ?? null,
      Number((p as { qty?: number }).qty) || 0,
      Number((p as { sale_price?: number }).sale_price) || 0,
      Number((p as { cost_price?: number }).cost_price) || 0,
      JSON.stringify(p),
    ]);
  }
  insProd.free();
  db.run("COMMIT");
  return db;
}

/* ---------- قراءات ---------- */

const scalar = (db: Database, sql: string, params: unknown[] = []): number => {
  const st = db.prepare(sql);
  try {
    st.bind(params as never);
    if (!st.step()) return 0;
    const row = st.get();
    return Number(row[0]) || 0;
  } finally {
    st.free();
  }
};

export const countInvoices = (db: Database) => scalar(db, "SELECT COUNT(*) FROM invoices");
export const salesTotal = (db: Database) => scalar(db, "SELECT COALESCE(SUM(sales_effect),0) FROM invoices");
export const paidTotal = (db: Database) => scalar(db, "SELECT COALESCE(SUM(paid),0) FROM invoices");
export const stockTotal = (db: Database) => scalar(db, "SELECT COALESCE(SUM(qty),0) FROM products");
/**
 * سطر المشتريات في الشاشة: المشتريات ناقص مرتجعاتها (زي `sums` في شاشة الفواتير بالحرف).
 * المبيعات ليها عمودها المحسوب (`sales_effect`)، والمشتريات ما كانتش في القاعدة أصلًا.
 */
export const purchasesTotal = (db: Database) =>
  scalar(
    db,
    "SELECT COALESCE(SUM(CASE WHEN type = 'purchase' THEN total WHEN type = 'purchase_return' THEN -total ELSE 0 END),0) FROM invoices",
  );

export const salesInMonthSql = (db: Database, month: string) =>
  scalar(db, "SELECT COALESCE(SUM(sales_effect),0) FROM invoices WHERE cairo_month = ?", [month]);
export const salesOnDaySql = (db: Database, day: string) =>
  scalar(db, "SELECT COALESCE(SUM(sales_effect),0) FROM invoices WHERE cairo_day = ?", [day]);

/** صفحة فواتير — ٥٠ صف افتراضيًا، بأحدث تاريخ. */
export function pageInvoices(db: Database, offset = 0, limit = 50): Invoice[] {
  // نفس ترتيب `compareNewest` بالحرف (invoice-order.ts): التاريخ الأحدث الأول، وبعده رقم المستند
  // الأعلى (واللي مالوش رقم آخر الكل)، وأخيرًا المعرّف — عشان صفحة من القاعدة وصفحة من المصفوفة
  // يبقوا نفس الصفوف بنفس الترتيب، وإلا «عرض المزيد» بيطلع وبيعيد نفس الفاتورة.
  const st = db.prepare(
    "SELECT payload FROM invoices ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
  );
  try {
    st.bind([limit, offset]);
    const out: Invoice[] = [];
    while (st.step()) out.push(JSON.parse(String(st.get()[0])) as Invoice);
    return out;
  } finally {
    st.free();
  }
}

/** أرصدة الأطراف من القاعدة: مجموع فواتير − مدفوعات + افتتاحي. */
export function partyBalancesSql(db: Database, limit = 50): Array<{ id: string; balance: number }> {
  const st = db.prepare(`
    SELECT p.id,
           COALESCE(p.opening_balance,0)
           + COALESCE((SELECT SUM(i.total) FROM invoices i WHERE i.party_id = p.id AND i.type IN ('cash_sale','credit_sale','purchase')),0)
           - COALESCE((SELECT SUM(pay.amount) FROM payments pay WHERE pay.party_id = p.id),0)
           AS balance
    FROM parties p
    ORDER BY balance DESC
    LIMIT ?`);
  try {
    st.bind([limit]);
    const out: Array<{ id: string; balance: number }> = [];
    while (st.step()) {
      const row = st.get();
      out.push({ id: String(row[0]), balance: Number(row[1]) || 0 });
    }
    return out;
  } finally {
    st.free();
  }
}

/* ---------- الحفظ ---------- */

export const SAVE_DEBOUNCE_MS = 1_000;

/**
 * الحفظ مؤجّل بحد أقصى ثانية، وفوري على الخروج. مينا ضيّع فواتير قبل كده — الحفظ أهم من السرعة.
 */
export class DeferredSaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  constructor(
    private readonly db: () => Database | null,
    private readonly write: (bytes: Uint8Array) => Promise<void>,
  ) {}

  markDirty(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, SAVE_DEBOUNCE_MS);
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    const db = this.db();
    if (!db) return;
    this.dirty = false;
    const bytes = db.export();
    noteDbBytes(bytes.length);
    await this.write(bytes).catch(() => {
      // الكتابة فشلت: نعيد المحاولة في أول فرصة بدل ما نعدّها محفوظة.
      this.dirty = true;
    });
  }

  get pending(): boolean {
    return this.dirty;
  }
}

/* ---------- المقارنة: الأرقام القديمة بالجديد، بالقرش ---------- */

const cents = (n: number) => Math.round(n * 100) / 100;

export interface CompareReport {
  ok: boolean;
  diffs: string[];
  numbers: Record<string, { js: number; sql: number }>;
}

/**
 * **ما نكملش لو رقم اختلف** (قرار مينا). كل رقم هنا بيتحسب مرتين: مرة بالدوال الحالية على
 * المصفوفة، ومرة بـSQL على نفس البيانات — والفرق لازم يكون صفر.
 */
export function compareWithJs(
  db: Database,
  snap: SnapshotForDb,
  jsNumbers: { count: number; sales: number; paid: number; stock: number; month: string; monthSales: number; day: string; daySales: number },
): CompareReport {
  const numbers: Record<string, { js: number; sql: number }> = {
    invoices: { js: jsNumbers.count, sql: countInvoices(db) },
    salesTotal: { js: jsNumbers.sales, sql: salesTotal(db) },
    paidTotal: { js: jsNumbers.paid, sql: paidTotal(db) },
    stock: { js: jsNumbers.stock, sql: stockTotal(db) },
    monthSales: { js: jsNumbers.monthSales, sql: salesInMonthSql(db, jsNumbers.month) },
    daySales: { js: jsNumbers.daySales, sql: salesOnDaySql(db, jsNumbers.day) },
  };
  const diffs: string[] = [];
  for (const [key, v] of Object.entries(numbers)) {
    if (cents(v.js) !== cents(v.sql)) diffs.push(`${key}: ${v.js} ≠ ${v.sql}`);
  }
  // أرصدة أول ٥٠ طرف: من القاعدة مقابل نفس الحساب على المصفوفة.
  const parties = [...(snap.customers ?? []), ...(snap.suppliers ?? [])];
  const invoices = snap.invoices ?? [];
  const payments = snap.payments ?? [];
  const jsBalance = (id: string) => {
    const opening = Number((parties.find((p) => p.id === id) as { opening_balance?: number } | undefined)?.opening_balance) || 0;
    const inv = invoices.filter((i) => i.party_id === id && ["cash_sale", "credit_sale", "purchase"].includes(i.invoice_type)).reduce((s, i) => s + (Number(i.total) || 0), 0);
    const pay = payments.filter((p) => p.party_id === id).reduce((s, p) => s + (Number(p.amount) || 0), 0);
    return opening + inv - pay;
  };
  for (const row of partyBalancesSql(db, 50)) {
    const js = cents(jsBalance(row.id));
    const sql = cents(row.balance);
    if (js !== sql) diffs.push(`balance ${row.id}: ${js} ≠ ${sql}`);
  }
  return { ok: diffs.length === 0, diffs, numbers };
}

/* ---------- بروتوكول الطلبات: نفس الكود في الـworker وفي المسار المباشر ---------- */

/**
 * **كل قراءة بتمر من هنا** (٢٠ ديسمبر ٢٠٢٦): الـworker والمسار المباشر (تست أو متصفح بلا Worker)
 * بيستخدموا نفس المنفّذ، فمفيش نسختين من منطق القراءة.
 */
export type DbRequest =
  | { kind: "count" }
  | { kind: "page"; offset: number; limit?: number }
  | { kind: "balances"; limit?: number }
  | { kind: "salesTotal" }
  | { kind: "purchasesTotal" }
  | { kind: "paidTotal" }
  | { kind: "stockTotal" }
  | { kind: "salesMonth"; month: string }
  | { kind: "salesDay"; day: string }
  | { kind: "rebuild"; snapshot: SnapshotForDb };

export type DbResponse =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

export function handleDbRequest(db: Database, req: DbRequest): DbResponse {
  try {
    switch (req.kind) {
      case "count":
        return { ok: true, value: countInvoices(db) };
      case "page":
        return { ok: true, value: pageInvoices(db, req.offset, req.limit ?? 50) };
      case "balances":
        return { ok: true, value: partyBalancesSql(db, req.limit ?? 50) };
      case "salesTotal":
        return { ok: true, value: salesTotal(db) };
      case "purchasesTotal":
        return { ok: true, value: purchasesTotal(db) };
      case "paidTotal":
        return { ok: true, value: paidTotal(db) };
      case "stockTotal":
        return { ok: true, value: stockTotal(db) };
      case "salesMonth":
        return { ok: true, value: salesInMonthSql(db, req.month) };
      case "salesDay":
        return { ok: true, value: salesOnDaySql(db, req.day) };
      default:
        return { ok: false, error: "unknown request" };
    }
  } catch (e) {
    return { ok: false, error: (e as Error)?.message ?? "query failed" };
  }
}
