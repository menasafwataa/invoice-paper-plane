/**
 * New ids for a backup that is being restored onto an account the rows did not come from.
 *
 * A backup carries the ids the rows had on the account that made it. Restoring it onto a new account
 * used to insert nothing at all: the ids still exist on the old account, `insert ... on conflict (id)
 * do nothing` sees the clash on the primary key (which is global, not per company) and skips every
 * row without an error. The restore then reported «موجود بالفعل» over an empty program.
 *
 * Renumbering the rows and every reference between them makes the same file a fresh set of rows on
 * the new account. What is not touched: the columns that say who owns the row (company_id, user_id,
 * created_by, branch_id) and the ids of people (member_id, group_id) - those are not rows in the file.
 */

/** A reference from a row in the file to another row in the file. */
interface Ref {
  table: string;
  column: string;
  /** The tables the value can point at: `party_id` is a customer on a sale and a supplier on a purchase. */
  targets: string[];
}

const REFS: Ref[] = [
  { table: "customers", column: "price_list_id", targets: ["price_lists"] },
  { table: "products", column: "category_id", targets: ["product_categories"] },
  { table: "invoices", column: "party_id", targets: ["customers", "suppliers"] },
  { table: "invoices", column: "ref_invoice_id", targets: ["invoices"] },
  { table: "invoices", column: "warehouse_id", targets: ["warehouses"] },
  { table: "invoice_items", column: "invoice_id", targets: ["invoices"] },
  { table: "invoice_items", column: "product_id", targets: ["products"] },
  { table: "invoice_items", column: "promo_id", targets: ["promotions"] },
  { table: "payments", column: "party_id", targets: ["customers", "suppliers"] },
  { table: "cheques", column: "customer_id", targets: ["customers"] },
  { table: "cheques", column: "payment_id", targets: ["payments"] },
  // التحويلات كانت بتضيع في أي استرجاع على حساب تاني: المخازن بتاخد معرّفات جديدة والتحويلة تفضل
  // على القديمة → `{"lost":{"stock_transfers":1},"reason":"المخزن الجاي أو الرايح مش موجود"}`.
  { table: "stock_transfers", column: "from_warehouse", targets: ["warehouses"] },
  { table: "stock_transfers", column: "to_warehouse", targets: ["warehouses"] },
  { table: "stock_transfers", column: "product_id", targets: ["products"] },
  { table: "stock_movements", column: "warehouse_id", targets: ["warehouses"] },
  { table: "stock_movements", column: "product_id", targets: ["products"] },
  { table: "payments", column: "invoice_id", targets: ["invoices"] },
  { table: "customer_visits", column: "customer_id", targets: ["customers"] },
  { table: "orders", column: "customer_id", targets: ["customers"] },
  { table: "orders", column: "invoice_id", targets: ["invoices"] },
  { table: "quotations", column: "party_id", targets: ["customers", "suppliers"] },
  { table: "quotations", column: "invoice_id", targets: ["invoices"] },
  { table: "price_list_prices", column: "list_id", targets: ["price_lists"] },
  { table: "price_list_prices", column: "product_id", targets: ["products"] },
  // سجل المخزون: السطر بيشاور على الصنف والمخزن، والاتنين بيتغيّروا في أي استرجاع على حساب جديد.
  { table: "stock_movements", column: "product_id", targets: ["products"] },
  { table: "stock_movements", column: "warehouse_id", targets: ["warehouses"] },
  { table: "product_stock", column: "product_id", targets: ["products"] },
  { table: "product_stock", column: "warehouse_id", targets: ["warehouses"] },
  { table: "promotions", column: "product_id", targets: ["products"] },
  { table: "stock_transfers", column: "product_id", targets: ["products"] },
  { table: "wanted_items", column: "customer_id", targets: ["customers"] },
  { table: "wanted_items", column: "order_id", targets: ["orders"] },
  { table: "wanted_items", column: "product_id", targets: ["products"] },
];

/** A row in the file. Tables are arrays of plain objects; `_meta` is an object. */
type Row = Record<string, unknown>;

const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

/** A fresh id, in the same shape the database makes. */
function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // Older or restricted environments: RFC 4122 version 4 from Math.random. The id only has to be
  // unique, and the database refuses a duplicate rather than writing over anything.
  const hex = "0123456789abcdef";
  let out = "";
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += "-";
    else if (i === 14) out += "4";
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

export interface RemapResult {
  data: Record<string, unknown>;
  /** How many rows got a new id. */
  rows: number;
  /** How many references were moved with them. */
  refs: number;
}

/**
 * The same file with every row id, and every reference to one, made new.
 *
 * A value that points at a row the file does not carry is left exactly as it is: the restore already
 * decides what to do with a reference to something that is not there, and guessing would be worse.
 */
export function remapIds(file: Record<string, unknown>): RemapResult {
  const out: Record<string, unknown> = {};
  const maps = new Map<string, Map<string, string>>();
  let rows = 0;

  for (const [table, value] of Object.entries(file)) {
    if (!Array.isArray(value)) {
      out[table] = value;
      continue;
    }
    const map = new Map<string, string>();
    maps.set(table, map);
    const next = value.map((row) => {
      if (!isRow(row)) return row;
      const id = row["id"];
      if (typeof id !== "string" || id === "") return { ...row };
      const fresh = newId();
      map.set(id, fresh);
      rows += 1;
      return { ...row, id: fresh };
    });
    out[table] = next;
  }

  let refs = 0;
  for (const ref of REFS) {
    const list = out[ref.table];
    if (!Array.isArray(list)) continue;
    const targets = ref.targets.map((t) => maps.get(t)).filter((m): m is Map<string, string> => Boolean(m));
    if (!targets.length) continue;
    out[ref.table] = list.map((row) => {
      if (!isRow(row)) return row;
      const value = row[ref.column];
      if (typeof value !== "string" || value === "") return row;
      for (const target of targets) {
        const moved = target.get(value);
        if (moved) {
          refs += 1;
          return { ...row, [ref.column]: moved };
        }
      }
      return row;
    });
  }

  /**
   * **`branch_id` معاها** (١٩ ديسمبر ٢٠٢٦).
   *
   * `branches` بتتصدّر وبتترجع، فصفوفها بتاخد معرّفات جديدة زي أي صف. و`branch_id` كان مستثنى من
   * الترقيم بقصد («بيقول مين صاحب الصف») — وده صح لـ`company_id`/`user_id`، **وغلط لـ`branch_id`**:
   * الفرع صف في الملف نفسه. النتيجة: فواتير بمخزن وفرع مش موجودين، و`product_stock.branch_id` على
   * فرع قديم ⇒ **المخزون يطلع صفر والفاتورة بلا فرع**، والاسترجاع يبان كأنه نجح.
   *
   * القاعدة هنا عامة بدل قايمة أعمدة: أي صف فيه `branch_id` والفرع ده موجود في الملف، بيتحوّل.
   * القيمة اللي بتشاور على فرع مش في الملف بتفضل زي ما هي (زي كل مرجع تاني).
   */
  const branchMap = maps.get("branches");
  if (branchMap && branchMap.size) {
    for (const [table, value] of Object.entries(out)) {
      if (!Array.isArray(value) || table === "branches") continue;
      out[table] = value.map((row) => {
        if (!isRow(row)) return row;
        const branch = row["branch_id"];
        if (typeof branch !== "string" || branch === "") return row;
        const moved = branchMap.get(branch);
        if (!moved) return row;
        refs += 1;
        return { ...row, branch_id: moved };
      });
    }
  }

  return { data: out, rows, refs };
}

/**
 * Rows in a file that carry no id, per table.
 *
 * A restore inserts with `on conflict (id) do nothing`, so a row without an id is inserted every time
 * and the same file restored twice duplicates it. The app's own export reads every table with
 * `select("*")`, so its files always carry ids; a file that does not is one that was edited by hand,
 * came from a version that did not write ids, or was cut short. The tables named here are the ones
 * whose restore is keyed by something else: the user's settings row is keyed by user_id, and the
 * company's settings row by company_id, so a missing id there changes nothing.
 */
const NO_ID_TABLES = new Set(["app_settings", "company_settings", "companies", "company_members", "_meta"]);

export function rowsWithoutId(file: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [table, value] of Object.entries(file)) {
    if (NO_ID_TABLES.has(table) || !Array.isArray(value)) continue;
    let missing = 0;
    for (const row of value) {
      const id = (row as { id?: unknown } | null)?.id;
      if (typeof id !== "string" || id === "") missing += 1;
    }
    if (missing > 0) out[table] = missing;
  }
  return out;
}
