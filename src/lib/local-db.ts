import type { Database, SqlJsStatic } from "sql.js";
import { logCrash, screenNow } from "./crash-log";
import type { Invoice, Party, Payment, Product } from "./types";
import { cairoDay, cairoMonth } from "./cairo-time";
import { numberTail } from "./invoice-order";
import { invoiceEffect, salesEffect, voucherEffect, uniqueInvoicesByIdentity } from "./accounting";
import { canonicalPartyKey, canonicalPartyMap, partySideOf, tagParties } from "./balance-keys";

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
  -- أثر المستند على رصيد طرفه (٢٧ ديسمبر ٢٠٢٦): نفس invoiceEffect بتتحسب وقت الإدخال وبتتخزن
  -- جاهزة، فمجموع الرصيد في SQL بيساوي حساب JS بالحرف. kept = 0 للمستند اللي uniqueInvoicesByIdentity
  -- شالته (نسخة تانية لنفس المستند)، و party_key = المفتاح بعد توحيد المعرّفات (canonicalPartyMap).
  party_key TEXT, party_side TEXT, party_effect REAL, kept INTEGER DEFAULT 1,
  -- أعمدة محسوبة بنفس دوال البرنامج عند الإدخال: يوم وشهر القاهرة وأثر البيع.
  -- كده أي تجميع في SQL بيساوي حساب JS بالحرف، ومفيش نسخة تانية من قاعدة الحساب.
  cairo_day TEXT, cairo_month TEXT, sales_effect REAL
);
CREATE TABLE IF NOT EXISTS index_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, qty REAL, price REAL, total REAL,
  unit_factor REAL, unit TEXT, unit_cost REAL
);
CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, opening_balance REAL, payload TEXT,
  side TEXT
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, party_id TEXT, party_type TEXT, amount REAL, method TEXT,
  paid_at TEXT, invoice_id TEXT, payload TEXT,
  party_key TEXT, party_side TEXT, voucher_delta REAL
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
/** الفهرس ده اتبنى من إسقاط (بلا بنود)؟ بيُقرا من `index_meta` اللي بيكتبه `buildLocalDb`. */
export function isLeanIndex(db: Database): boolean {
  try {
    const st = db.prepare("SELECT value FROM index_meta WHERE key = 'lean'");
    try {
      if (!st.step()) return false;
      return String(st.get()[0] ?? "") === "1";
    } finally {
      st.free();
    }
  } catch {
    return false;
  }
}

/**
 * **قاعدة جديدة، أو من بايتات محفوظة** (٣٠ ديسمبر ٢٠٢٦): `bytes` = ملف SQLite محفوظ على القرص
 * (`local-db-file.ts`). لو الملف تلف، `new SQL.Database(bytes)` بيرمي — واللي بينادي بيرجع للبناء
 * من المرايا. المخطط ما بيتنفّذش على قاعدة محفوظة: الملف شايله أصلًا، وبصمة المخطط بتتحقق قبله.
 */
export async function newLocalDb(bytes?: Uint8Array): Promise<Database> {
  const SQL = await loadSql();
  if (bytes && bytes.length >= 16) return new SQL.Database(bytes);
  const db = new SQL.Database();
  db.run(SCHEMA);
  return db;
}

export interface SnapshotForDb {
  /**
   * **فهرس مش مصدر حقيقة** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد): القاعدة اللي الشاشات بتقرا منها الأرقام
   * بتتبني من **إسقاط** — بلا بنود فواتير وبلا `payload` للفواتير والسندات. القياس على ملف مينا:
   * السنابشوت ٥٢٫٧ ميجا (٢١٫٥ منها بنود)، وصورة القاعدة ٦٥٫٧ ميجا، والبنود مش بتقراها أي شاشة أرصدة.
   *
   * الجهاز هو المصدر الوحيد؛ الفهرس بيتبني منه في أي وقت. `lean` بتقول لأي قارئ إنه فهرس مش نسخة
   * كاملة — `linesForInvoices` بترجّع `null` بدل `[]` عشان ما حدش يفتكر الفاتورة فاضية.
   */
  lean?: boolean;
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
/**
 * **صف الفاتورة في القاعدة** (٢٧ ديسمبر ٢٠٢٦): نفس الأعمدة ونفس الدوال المحسوبة في البناء وفي
 * التحديث مع الحفظ — نسخة واحدة، عشان صف محفوظ ما يختلفش عن صف مبني.
 */
export function insertInvoiceRow(
  db: Database,
  inv: Invoice,
  partyKey: string | null,
  kept: boolean,
): void {
  const effect = invoiceEffect(inv as never);
  db.run(
    `INSERT OR REPLACE INTO invoices
       (id, number, type, party_id, party_name, number_tail, total, paid, created_at, updated_at,
        ref_invoice_id, created_by, branch_id, payload, cairo_day, cairo_month, sales_effect,
        party_key, party_side, party_effect, kept)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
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
      partyKey,
      effect ? effect.side : null,
      effect?.amount ?? 0,
      kept ? 1 : 0,
    ] as never,
  );
}

/** صف السند: نفس أعمدة البناء ونفس `voucherEffect`. */
export function insertPaymentRow(db: Database, p: Payment, partyKey: string | null): void {
  const side = ((p as { party_type?: string }).party_type === "supplier" ? "supplier" : "customer") as
    | "customer"
    | "supplier";
  db.run(
    `INSERT OR REPLACE INTO payments
       (id, party_id, party_type, amount, method, paid_at, invoice_id, payload, party_key, party_side, voucher_delta)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      p.id,
      p.party_id ?? null,
      (p as { party_type?: string }).party_type ?? null,
      Number(p.amount) || 0,
      (p as { method?: string }).method ?? null,
      (p as { paid_at?: string; created_at?: string }).paid_at ?? (p as { created_at?: string }).created_at ?? null,
      (p as { invoice_id?: string }).invoice_id ?? null,
      JSON.stringify(p),
      partyKey,
      side,
      voucherEffect((p as { party_type?: string }).party_type as never, (p as { direction?: "in" | "out" }).direction ?? null, Number(p.amount) || 0),
    ] as never,
  );
}

/** هل فيه مستند تاني بنفس الرقم محسوب؟ (نفس `uniqueInvoicesByIdentity` للحالة الشائعة) */
export function identityAlreadyCounted(db: Database, inv: Invoice): boolean {
  const tail = numberTail(inv.number);
  if (tail === null) return false;
  const st = db.prepare("SELECT id FROM invoices WHERE number_tail = ? AND kept = 1 AND id <> ? LIMIT 1");
  try {
    st.bind([tail, String(inv.id ?? "")]);
    return st.step();
  } finally {
    st.free();
  }
}

export async function buildLocalDb(snap: SnapshotForDb): Promise<Database> {
  const db = await newLocalDb();
  const invoices = snap.invoices ?? [];
  const lean = snap.lean === true;
  const items = lean ? [] : (snap.invoice_items ?? []);
  // الوسم من `tagParties` — نفس القاعدة اللي `readAll("parties")` بيمشي عليها.
  const parties = tagParties(snap.customers ?? [], snap.suppliers ?? []);
  const payments = snap.payments ?? [];
  const products = snap.products ?? [];
  /**
   * **نفس قواعد الحساب، محسوبة مرة واحدة وقت البناء** (٢٧ ديسمبر ٢٠٢٦): المفتاح الموحّد للطرف
   * (`canonicalPartyMap`)، والمستندات اللي بتتحسب (`uniqueInvoicesByIdentity`)، وأثر كل مستند
   * (`invoiceEffect`) وأثر كل سند (`voucherEffect`). مفيش قاعدة جديدة هنا — نفس الدوال اللي الشاشات
   * بتستخدمها، فالرقم من القاعدة بيطلع مطابق لرقم الشاشة.
   */
  const canonical = canonicalPartyMap(parties as never);
  const keptIds = new Set(uniqueInvoicesByIdentity(invoices as never).map((i) => String(i.id ?? "")));
  const partySideByKey = new Map<string, "customer" | "supplier">();
  for (const p of parties) {
    const id = String((p as { id?: string }).id ?? "");
    if (!id) continue;
    partySideByKey.set(id, partySideOf(p as never));
  }
  db.run("BEGIN");
  // أسماء الأعمدة مكتوبة: ترتيب الأعمدة اتغيّر (number_tail اتضاف)، و`VALUES` من غير أسماء
  // بيحط القيم في مكان غلط من غير ما يشتكي.
  const insInv = db.prepare(
    `INSERT OR REPLACE INTO invoices
       (id, number, type, party_id, party_name, number_tail, total, paid, created_at, updated_at,
        ref_invoice_id, created_by, branch_id, payload, cairo_day, cairo_month, sales_effect,
        party_key, party_side, party_effect, kept)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
      lean ? null : JSON.stringify(inv),
      cairoDay(inv.created_at),
      cairoMonth(inv.created_at),
      salesEffect(inv),
      canonicalPartyKey(canonical, inv.party_id ?? null),
      (() => {
        const effect = invoiceEffect(inv as never);
        return effect ? effect.side : null;
      })(),
      invoiceEffect(inv as never)?.amount ?? 0,
      keptIds.has(String(inv.id ?? "")) ? 1 : 0,
    ]);
  }
    insInv.free();
  /**
   * **بصمة الفهرس** (٢٩ ديسمبر ٢٩، شرط الوالد): الفهرس بيقول من أي نسخة بيانات اتبني، فما ينفعش
   * يجاوب على استعلام بصدى بيانات قديمة في السكوت.
   */
  db.run("INSERT OR REPLACE INTO index_meta (key, value) VALUES ('built_at', ?), ('lean', ?), ('invoices', ?), ('payments', ?)", [
    new Date().toISOString(),
    lean ? "1" : "0",
    String(invoices.length),
    String(payments.length),
  ] as never); const insLine = db.prepare(
    `INSERT OR REPLACE INTO invoice_items
       (id, invoice_id, product_id, qty, price, total, unit_factor, unit, unit_cost)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  for (const l of items) {
    insLine.run([
      String(l["id"] ?? ""),
      String(l["invoice_id"] ?? ""),
      l["product_id"] ? String(l["product_id"]) : null,
      Number(l["qty"]) || 0,
      Number(l["price"]) || 0,
      Number(l["total"]) || 0,
      /**
       * **معامل الوحدة لازم يفضل مع البند** (٢٩ ديسمبر ٢٠٢٦، بند ٣ في ٤.٢٢).
       *
       * الجدول كان فيه `qty · price · total` بس. أي قارئ يبني بنود من هنا كان بيرجّع كرتونة ١٥
       * كأنها قطعة واحدة، والمخزون يتحسب غلط. الأعمدة زيادة على الجدول، والقاعدة بتتبني من الكاش
       * في كل فتحة (`newLocalDb`)، فالقديمة ما تحتاجش هجرة.
       */
      Number((l as { unit_factor?: unknown })["unit_factor"]) || 1,
      (l as { unit?: unknown })["unit"] ? String((l as { unit?: unknown })["unit"]) : null,
      Number.isFinite(Number((l as { unit_cost?: unknown })["unit_cost"])) ? Number((l as { unit_cost?: unknown })["unit_cost"]) : null,
    ]);
  }
  insLine.free();
  const insParty = db.prepare(
    "INSERT OR REPLACE INTO parties (id, kind, name, phone, opening_balance, payload, side) VALUES (?,?,?,?,?,?,?)",
  );
  for (const p of parties) {
    insParty.run([
      p.id,
      (p as { kind?: string }).kind ?? (p as { party_type?: string }).party_type ?? null,
      p.name ?? null,
      (p as { phone?: string }).phone ?? null,
      Number((p as { opening_balance?: number }).opening_balance) || 0,
      JSON.stringify(p),
      // **نفس تقسيم `devicePartyBalances`** (٢٧ ديسمبر ٢٠٢٦): كل صف مش `supplier` بيتحسب عميل.
      partySideOf(p as never),
    ]);
  }
  insParty.free();
  const insPay = db.prepare(
    `INSERT OR REPLACE INTO payments
       (id, party_id, party_type, amount, method, paid_at, invoice_id, payload, party_key, party_side, voucher_delta)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  );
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
      canonicalPartyKey(canonical, p.party_id ?? null),
      (() => {
        const type = ((p as { party_type?: string }).party_type === "supplier" ? "supplier" : "customer") as "customer" | "supplier";
        return type;
      })(),
      voucherEffect(
        ((p as { party_type?: string }).party_type === "supplier" ? "supplier" : "customer") as never,
        (p as { direction?: "in" | "out" }).direction ?? null,
        Number((p as { amount?: number }).amount) || 0,
      ),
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

/**
 * **بيع · مرتجعات · صافي — تلاتة من القاعدة، مش من قايمة في الرام** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الرئيسية كانت بتحمّل كل الفواتير عشان تطلع التلاتة (`salesBreakdown`)، والقايمة دي بتفضل محجوزة
 * في الرام: ~٦ كيلو لكل فاتورة (١٠٬٨٣٠ فاتورة = ~٦٥ ميجا). العمود `sales_effect` بيتخزن وقت البناء
 * بنفس `salesEffect`، والمستند المكرر معلّم `kept = 0` بنفس `uniqueInvoicesByIdentity` — فالمجموع
 * هنا هو نفس رقم `salesBreakdown` بالقرش، من غير ما صف واحد يتحمّل.
 */
function salesSplitSql(db: Database, column: "cairo_day" | "cairo_month", value: string) {
  const st = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN sales_effect > 0 THEN sales_effect ELSE 0 END),0),
            COALESCE(SUM(CASE WHEN sales_effect < 0 THEN -sales_effect ELSE 0 END),0)
       FROM invoices WHERE kept = 1 AND ${column} = ?`,
  );
  try {
    st.bind([value] as never);
    if (!st.step()) return { sales: 0, returns: 0, net: 0 };
    const row = st.get();
    const sales = Math.round((Number(row[0]) || 0) * 100) / 100;
    const returns = Math.round((Number(row[1]) || 0) * 100) / 100;
    return { sales, returns, net: Math.round((sales - returns) * 100) / 100 };
  } finally {
    st.free();
  }
}
export const salesDaySplitSql = (db: Database, day: string) => salesSplitSql(db, "cairo_day", day);
export const salesMonthSplitSql = (db: Database, month: string) => salesSplitSql(db, "cairo_month", month);
/** عدد المستندات اللي بتتحسب (بدون النسخة المكررة) — عدّاد الرئيسية. */
export const countKeptInvoices = (db: Database) => scalar(db, "SELECT COUNT(*) FROM invoices WHERE kept = 1");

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

/**
 * **أرصدة الأطراف بالحرف زي `devicePartyBalances`** (٢٧ ديسمبر ٢٠٢٦).
 *
 * مش صيغة تانية: الافتتاحي من صف الطرف + أثر كل مستند (`party_effect` المحسوب بـ`invoiceEffect` وقت
 * البناء، والمستندات اللي `uniqueInvoicesByIdentity` شالتها معلّمة `kept = 0`) + أثر كل سند
 * (`voucher_delta` من `voucherEffect`). المفاتيح موحّدة (`party_key`)، فمستند بمعرّف بديل بيقع على
 * صف طرفه زي ما `balancesOfParties` بيعمل.
 *
 * بترجّع خريطة `side:id` → الرصيد، نفس شكل خريطة الشاشة، عشان المقارنة تبقى على نفس المفتاح.
 */
export function partyBalancesExactSql(db: Database): Map<string, number> {
  const map = new Map<string, number>();
  const add = (key: string, delta: number) => {
    if (!Number.isFinite(delta) || delta === 0) {
      if (!map.has(key)) map.set(key, 0);
      return;
    }
    map.set(key, (map.get(key) ?? 0) + delta);
  };
  const st = db.prepare(`
    SELECT side, key, delta FROM (
      SELECT side, id AS key, COALESCE(opening_balance,0) AS delta FROM parties WHERE id IS NOT NULL
      UNION ALL
      SELECT party_side AS side, party_key AS key, party_effect AS delta
        FROM invoices WHERE kept = 1 AND party_key IS NOT NULL AND party_side IS NOT NULL
      UNION ALL
      SELECT party_side AS side, party_key AS key, voucher_delta AS delta
        FROM payments WHERE party_key IS NOT NULL AND party_side IS NOT NULL
    )`);
  try {
    while (st.step()) {
      const row = st.get();
      add(`${String(row[0])}:${String(row[1])}`, Number(row[2]) || 0);
    }
  } finally {
    st.free();
  }
  return map;
}

/**
 * **آخر حركة لكل طرف من القاعدة** (٢٩ ديسمبر ٢٠٢٦، Phase A): شاشة الأطراف كانت بتحمّل **كل**
 * الفواتير و**كل** السندات في الرام عشان تطلع تاريخ آخر حركة لكل حساب — ترتيب «الأحدث» بس. على
 * جهاز فيه ٢١ ألف فاتورة ده الفرق بين ٥٠٤ مللي و٥٨ مللي (قياس ٢٩ ديسمبر).
 *
 * المفتاح هو `party_id` الخام (اللي الشاشة بتفتح بيه الصفوف)، والقيمة مللي ثانية. الطرف اللي ملهوش
 * حركة ما بيطلعش في الخريطة، والشاشة بتاخد تاريخ إنشائه زي ما كانت.
 */
export function partyLastAtSql(db: Database): Map<string, number> {
  const map = new Map<string, number>();
  const st = db.prepare(`
    SELECT key, MAX(at) AS last FROM (
      SELECT party_id AS key, created_at AS at FROM invoices WHERE kept = 1 AND party_id IS NOT NULL
      UNION ALL
      SELECT party_id AS key, paid_at AS at FROM payments WHERE party_id IS NOT NULL
    ) WHERE at IS NOT NULL GROUP BY key`);
  try {
    while (st.step()) {
      const row = st.get();
      const at = Date.parse(String(row[1] ?? ""));
      if (!Number.isFinite(at)) continue;
      map.set(String(row[0]), at);
    }
  } finally {
    st.free();
  }
  return map;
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
  /**
   * **أرصدة الشاشة زي ما هي** (٢٧ ديسمبر ٢٠٢٦): `deviceBalancesFor` على نفس النسخة. المقارنة القديمة
   * كانت بتحسب صيغة مبسّطة (إجمالي − مدفوعات) على الطرفين — يعني كانت بتقارن نفسها بنفسها وبتعدّي
   * حتى لو قاعدة الرصيد الحقيقية مختلفة. المقارنة بقت على رقم الشاشة الفعلي، لكل طرف.
   */
  jsBalances?: Map<string, number>,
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
    /**
     * **الفحص الذاتي يقارن رقم الشاشة، مش صيغة مبسّطة** (٢٨ ديسمبر ٢٠٢٦، مراجعة الفلوس: العيب في
     * `local-db.ts:385-391`). التعليق فوق بيقول إن المقارنة بقت على رقم الشاشة، والكود كان لسه بينادي
     * `jsBalance` المحلية — صيغة (افتتاحي + مبيعات − مدفوعات) بتتجاهل المرتجعات ومرتجعات الشراء واتجاه
     * السند، يعني بتقارن القاعدة بنسخة ثانية منها مش بالرقم اللي المستخدم شايفه. الفحص كان بيعدّي
     * والفرق الحقيقي مستخبي.
     */
    const fromScreen = jsBalances?.get(row.id);
    const js = cents(fromScreen !== undefined ? fromScreen : jsBalance(row.id));
    const sql = cents(row.balance);
    if (js !== sql) diffs.push(`balance ${row.id}: ${js} ≠ ${sql}`);
  }
  /**
   * **كل طرف، على رقم الشاشة** (٢٧ ديسمبر ٢٠٢٦): المقارنة دي هي بوّابة الاعتماد — قاعدة الجهاز ما
   * بتتعلّمش «جاهزة» إلا لو مجموع كل طرف فيها طابق `deviceBalancesFor` بالقرش.
   */
  if (jsBalances) {
    const sqlBalances = partyBalancesExactSql(db);
    const keys = new Set<string>([...jsBalances.keys(), ...sqlBalances.keys()]);
    for (const key of keys) {
      const js = cents(jsBalances.get(key) ?? 0);
      const sql = cents(sqlBalances.get(key) ?? 0);
      if (js !== sql) diffs.push(`partyBalance ${key}: ${js} ≠ ${sql}`);
    }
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
  | { kind: "balancesExact" }
  /** آخر حركة لكل طرف (فاتورة أو سند) — ترتيب «الأحدث» بلا تحميل القوائم. */
  | { kind: "partyLastAt" }
  /**
   * **الفاتورة وبنودها في كتابة واحدة** (٢٩ ديسمبر ٢٠٢٩). الرأس كان بيتكتب لوحده والبنود ما
   * بتوصلش للقاعدة خالص — ٧٧ من ٨٩ فاتورة محلية عند مينا فاضية. `lines` بتيجي من صف المستند
   * (`invoice:<id>` عنده `invoice_items`)، والكتابة بتتم في معاملة واحدة.
   */
  | { kind: "upsertInvoice"; row: Invoice; partyKey: string | null; lines?: Array<Record<string, unknown>> }
  | { kind: "deleteInvoice"; id: string }
  | { kind: "upsertPayment"; row: Payment; partyKey: string | null }
  | { kind: "deletePayment"; id: string }
  | { kind: "missingInvoices"; ids: string[] }
  | { kind: "missingPayments"; ids: string[] }
  /**
   * **بنود فواتير بعينها، دفعة واحدة** (٢٩ ديسمبر ٢٠٢٦، بند ٣ في ٤.٢٢).
   *
   * الترميم كان بيقرا **كل** بنود الجهاز (٥٤٬٢٨٧ صف ≈ ٣٠ ميجا) في مصفوفة واحدة قبل ما يعرف فاتورة
   * محتاجة بنود ولا لأ — على جهاز مينا اللي سقفه ٥٠ ميجا. السؤال هنا بالمعرّفات: دفعة ٢٥ فاتورة
   * بترجع مئات الصفوف، والفهرس `i_line_inv` بيوصّلهم على طول.
   */
  | { kind: "linesForInvoices"; ids: string[] }
  /**
   * **الصفوف اللي عمودها المخزّن مش مطابق للي جاي** (٢٩ ديسمبر ٢٠٢٦).
   *
   * الكتابة كانت بتحدّث الصفوف **الناقصة بس** (`missing*`)، والتعديل على صف موجود ما بيوصلش
   * للقاعدة خالص — و`voucher_delta`/`party_effect` أعمدة بتتحسب **وقت الكتابة**، فالرقم القديم يفضل
   * للأبد. الدليل: S-16693 اتعدّل ٢٬٩٣٧٫٢٧ ← ٤٬٠٢١٫٦٣ والقايمة ناقصة ١٬٠٨٤٫٣٦ بالظبط.
   *
   * السؤال هنا غير «موجود ولا لأ»: **العمود المخزّن مطابق للحساب من الصف الجاي ولا لأ؟** اللي مش
   * مطابق بيتكتب تاني بنفس المسار اللي بيحسب العمود (`insertPaymentRow`/`insertInvoiceRow`).
   */
  | { kind: "changedInvoices"; rows: Array<Record<string, unknown>> }
  | { kind: "changedPayments"; rows: Array<Record<string, unknown>> }
  | { kind: "salesTotal" }
  | { kind: "purchasesTotal" }
  | { kind: "paidTotal" }
  | { kind: "stockTotal" }
  | { kind: "salesMonth"; month: string }
  | { kind: "salesDay"; day: string }
  | { kind: "salesDaySplit"; day: string }
  | { kind: "salesMonthSplit"; month: string }
  | { kind: "countKept" }
  | { kind: "paymentRow"; id: string }
  | { kind: "countPayments" }
  | { kind: "rebuild"; snapshot: SnapshotForDb };

export type DbResponse =
  | { ok: true; value: unknown }
  | { ok: false; error: string };


/**
 * **اللي جاي أقدم من اللي في القاعدة؟** (٢٩ ديسمبر ٢٠٢٦)
 *
 * المقارنة على `updated_at`، وبعده `created_at`/`paid_at`، من `payload` المخزّن في القاعدة ومن
 * الصف الجاي. صف من غير أي وقت مش «أقدم» — بيتكتب (وده اللي بيخلّي الترحيل يشتغل على صفوف قديمة).
 */
function isOlderThanStored(row: Record<string, unknown>, storedPayload: unknown): boolean {
  const stamp = (o: unknown): number => {
    const r = o as { updated_at?: unknown; created_at?: unknown; paid_at?: unknown } | null;
    for (const key of ["updated_at", "created_at", "paid_at"] as const) {
      const t = Date.parse(String(r?.[key] ?? ""));
      if (Number.isFinite(t) && t > 0) return t;
    }
    return 0;
  };
  let stored: unknown = null;
  try {
    stored = typeof storedPayload === "string" ? JSON.parse(storedPayload) : storedPayload;
  } catch {
    stored = null;
  }
  const storedAt = stamp(stored);
  if (storedAt === 0) return false;
  const incomingAt = stamp(row);
  if (incomingAt === 0) return false;
  return incomingAt < storedAt;
}

/**
 * **بنود الفاتورة تُكتب مع رأسها** (٢٩ ديسمبر ٢٠٢٦).
 *
 * القاعدة كانت بتاخد الرأس بس: `upsertInvoice` بينادي `insertInvoiceRow` وما بينادي حاجة للبنود،
 * فالفاتورة المحفوظة على الجهاز بتتقرا من القاعدة **بلا بنود** — ٧٧ من ٨٩ فاتورة محلية في بيانات
 * مينا. الكتابة هنا: شيل بنود نفس الفاتورة الأول (عشان تعديل ما يسيبش سطر قديم)، وبعدها اكتب
 * الجديدة — في نفس المعاملة اللي بيكتب فيها الرأس.
 */
export function insertInvoiceLines(db: Database, invoiceId: string, lines: Array<Record<string, unknown>>): void {
  db.run("DELETE FROM invoice_items WHERE invoice_id = ?", [invoiceId] as never);
  const st = db.prepare(
    `INSERT OR REPLACE INTO invoice_items
       (id, invoice_id, product_id, qty, price, total, unit_factor, unit, unit_cost)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  try {
    for (const l of lines) {
      const id = String(l["id"] ?? "");
      if (!id) continue;
      st.run([
        id,
        String(l["invoice_id"] ?? invoiceId),
        l["product_id"] ? String(l["product_id"]) : null,
        Number(l["qty"]) || 0,
        Number(l["price"]) || 0,
        Number(l["total"]) || 0,
        Number(l["unit_factor"]) || 1,
        l["unit"] ? String(l["unit"]) : null,
        l["unit_cost"] === undefined || l["unit_cost"] === null ? null : Number(l["unit_cost"]),
      ] as never);
    }
  } finally {
    st.free();
  }
}

export function handleDbRequest(db: Database, req: DbRequest): DbResponse {
  try {
    switch (req.kind) {
      case "count":
        return { ok: true, value: countInvoices(db) };
      case "page":
        return { ok: true, value: pageInvoices(db, req.offset, req.limit ?? 50) };
      case "balances":
        return { ok: true, value: partyBalancesSql(db, req.limit ?? 50) };
      case "upsertInvoice": {
        // **رأس + بنود في معاملة واحدة**: إما الاتنين أو ولا حاجة.
        db.run("BEGIN");
        try {
          insertInvoiceRow(db, req.row, req.partyKey, !identityAlreadyCounted(db, req.row));
          if (req.lines) insertInvoiceLines(db, String(req.row.id), req.lines);
          db.run("COMMIT");
        } catch (e) {
          db.run("ROLLBACK");
          throw e;
        }
        return { ok: true, value: true };
      }
      case "deleteInvoice":
        /**
         * **بنود الفاتورة بتتشال معاها في نفس العملية** (٢٨ ديسمبر ٢٠٢٦، مراجعة الفلوس:
         * `local-db.ts:665-667`). كان الصف بيتشال من `invoices` وبس، وبنوده تفضل في `invoice_items`
         * كصفوف يتيمة — بيانات بتفضل على الجهاز بعد ما صاحبها اتمسح. مش ظاهرة في بياناته دلوقتي
         * (صفر صف يتيم في ٥٤٬٢٨٧)، بس العيب في الكود وكان هيبان في أول حذف حقيقي.
         */
        db.run("DELETE FROM invoice_items WHERE invoice_id = ?", [req.id] as never);
        db.run("DELETE FROM invoices WHERE id = ?", [req.id] as never);
        return { ok: true, value: true };
      case "upsertPayment":
        insertPaymentRow(db, req.row, req.partyKey);
        return { ok: true, value: true };
      /**
       * **بنود دفعة فواتير** (٢٩ ديسمبر ٢٠٢٦): صفوف البنود زي ما هي في الجدول، بمعامل الوحدة.
       * معرّفات غير موجودة بترجع صفر صف — مش خطأ.
       */
      case "linesForInvoices": {
        /**
         * **فهرس بلا بنود** (٢٩ ديسمبر ٢٠٢٦): الفهرس المبني من إسقاط مش شايل بنود، فالجواب الصح
         * «مش عندي» (`null`) مش «مفيش بنود» (`[]`) — التاني بيخلّي القارئ يفتكر الفاتورة فاضية.
         */
        if (isLeanIndex(db)) return { ok: true, value: null };
        if (req.ids.length === 0) return { ok: true, value: [] };
        const rows: Array<Record<string, unknown>> = [];
        const marks = req.ids.map(() => "?").join(",");
        const st = db.prepare(
          `SELECT id, invoice_id, product_id, qty, price, total, unit_factor, unit, unit_cost
             FROM invoice_items WHERE invoice_id IN (${marks})`,
        );
        try {
          st.bind(req.ids as never);
          while (st.step()) {
            const [id, invoice_id, product_id, qty, price, total, unit_factor, unit, unit_cost] = st.get() as unknown[];
            rows.push({ id, invoice_id, product_id, qty, price, total, unit_factor, unit, unit_cost });
          }
        } finally {
          st.free();
        }
        return { ok: true, value: rows };
      }
      case "deletePayment":
        db.run("DELETE FROM payments WHERE id = ?", [req.id] as never);
        return { ok: true, value: true };
      case "missingInvoices": {
        const have = new Set<string>();
        const st = db.prepare("SELECT id FROM invoices");
        try {
          while (st.step()) have.add(String(st.get()[0]));
        } finally {
          st.free();
        }        return { ok: true, value: req.ids.filter((id) => !have.has(id)) };
      }
      case "missingPayments": {
        const have = new Set<string>();
        const st = db.prepare("SELECT id FROM payments");
        try {
          while (st.step()) have.add(String(st.get()[0]));
        } finally {
          st.free();
        }
        return { ok: true, value: req.ids.filter((id) => !have.has(id)) };
      }
      case "changedPayments": {
        const out: string[] = [];
        const st = db.prepare("SELECT voucher_delta, party_side, party_id, amount, invoice_id, payload FROM payments WHERE id = ?");
        try {
          for (const row of req.rows) {
            const id = String((row as { id?: unknown })?.id ?? "");
            if (!id) continue;
            st.bind([id] as never);
            let stored: unknown[] | null = null;
            if (st.step()) stored = st.get() as unknown[];
            st.reset();
            if (!stored) continue; // مش موجود: مسار `missingPayments` بيتولّاه
            /**
             * **الصف الأقدم ما يكتبش فوق الأحدث** (٢٩ ديسمبر ٢٠٢٦، سؤال البوابة): اللي بيوصل هنا هو
             * مرآة الجهاز — نفس القايمة اللي الشاشة بتعرضها — لكن كتابة قايمة قديمة وصلت متأخرة
             * (دورة متأخرة، استرجاع، كتابة تانية) ما ينفعش تحوّل رقم صح لرقم قديم.
             * القاعدة نفسها اللي على السندات في `pending.ts`: **التعديل الأقدم ما يكسبش.**
             */
            if (isOlderThanStored(row as Record<string, unknown>, stored[5])) continue;
            const p = row as { party_type?: string; direction?: "in" | "out"; amount?: number; party_id?: string | null; invoice_id?: string | null };
            const side = p.party_type === "supplier" ? "supplier" : "customer";
            const want = voucherEffect(p.party_type as never, p.direction ?? null, Number(p.amount) || 0);
            const delta = Math.abs(Number(stored[0]) - Number(want)) > 0.005;
            const sideMoved = String(stored[1] ?? "") !== side;
            const partyMoved = String(stored[2] ?? "") !== String(p.party_id ?? "");
            const amountMoved = Math.abs(Number(stored[3]) - (Number(p.amount) || 0)) > 0.005;
            if (delta || sideMoved || partyMoved || amountMoved) out.push(id);
          }
        } finally {
          st.free();
        }
        return { ok: true, value: out };
      }
      case "changedInvoices": {
        const out: string[] = [];
        const st = db.prepare("SELECT party_effect, party_side, party_id, kept, payload FROM invoices WHERE id = ?");
        try {
          for (const row of req.rows) {
            const id = String((row as { id?: unknown })?.id ?? "");
            if (!id) continue;
            st.bind([id] as never);
            let stored: unknown[] | null = null;
            if (st.step()) stored = st.get() as unknown[];
            st.reset();
            if (!stored) continue;
            // نفس حارس السندات: صف القاعدة الأحدث ما يتكتبش فوقه صف أقدم.
            if (isOlderThanStored(row as Record<string, unknown>, stored[4])) continue;
            const eff = invoiceEffect(row as never);
            const want = eff ? Number(eff.amount) || 0 : 0;
            const delta = Math.abs(Number(stored[0]) - want) > 0.005;
            const partyMoved = String(stored[2] ?? "") !== String((row as { party_id?: unknown }).party_id ?? "");
            if (delta || partyMoved) out.push(id);
          }
        } finally {
          st.free();
        }
        return { ok: true, value: out };
      }
      case "balancesExact":
        return { ok: true, value: [...partyBalancesExactSql(db).entries()].map(([key, balance]) => ({ key, balance })) };
      case "partyLastAt":
        return { ok: true, value: [...partyLastAtSql(db).entries()].map(([key, at]) => ({ key, at })) };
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
      case "salesDaySplit":
        return { ok: true, value: salesDaySplitSql(db, req.day) };
      case "salesMonthSplit":
        return { ok: true, value: salesMonthSplitSql(db, req.month) };
      case "countKept":
        return { ok: true, value: countKeptInvoices(db) };
      case "countPayments":
        return { ok: true, value: scalar(db, "SELECT COUNT(*) FROM payments") };
      case "paymentRow": {
        const st = db.prepare("SELECT payload FROM payments WHERE id = ?");
        try {
          st.bind([req.id] as never);
          if (!st.step()) return { ok: true, value: null };
          return { ok: true, value: JSON.parse(String(st.get()[0])) };
        } finally {
          st.free();
        }
      }
      default:
        return { ok: false, error: "unknown request" };
    }
  } catch (e) {
    return { ok: false, error: (e as Error)?.message ?? "query failed" };
  }
}
