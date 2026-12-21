import type { Database } from "sql.js";
import { handleDbRequest, type DbRequest, type SnapshotForDb } from "./local-db";
import type { DbDriver } from "./db-driver";

/**
 * الترحيل من قاعدة sql.js القديمة للمحرك الأصلي: نسخة أولًا، وبعدها نقل، وبعدها مطابقة كل رقم.
 * لو أي خطوة فشلت، القاعدة القديمة تفضل زي ما هي — مفيش مسح ولا كتابة عليها.
 */
export type MigrationResult =
  | { ok: true; checked: number }
  | { ok: false; step: "backup" | "copy" | "verify"; reason: string };

export type VerifyRequest = DbRequest;

export const VERIFY_REQUESTS: VerifyRequest[] = [
  { kind: "count" },
  { kind: "salesTotal" },
  { kind: "purchasesTotal" },
  { kind: "paidTotal" },
  { kind: "stockTotal" },
  { kind: "page", offset: 0, limit: 200 },
  { kind: "balances", limit: 200 },
];

const rows = (db: Database, sql: string): Array<Record<string, unknown>> => {
  const st = db.prepare(sql);
  const out: Array<Record<string, unknown>> = [];
  try {
    while (st.step()) {
      const row = st.getAsObject() as Record<string, unknown>;
      out.push(row);
    }
  } finally {
    st.free();
  }
  return out;
};

const parsePayload = (raw: unknown): Record<string, unknown> => {
  try {
    return JSON.parse(String(raw)) as Record<string, unknown>;
  } catch {
    return {};
  }
};

export function readSnapshotFromSqlJs(db: Database): SnapshotForDb {
  const invoices = rows(db, "SELECT payload FROM invoices").map((r) => parsePayload(r["payload"]));
  const parties = rows(db, "SELECT payload FROM parties").map((r) => parsePayload(r["payload"]));
  const payments = rows(db, "SELECT payload FROM payments").map((r) => parsePayload(r["payload"]));
  const products = rows(db, "SELECT payload FROM products").map((r) => parsePayload(r["payload"]));
  const items = rows(db, "SELECT id, invoice_id, product_id, qty, price, total FROM invoice_items");
  const kindOf = (p: Record<string, unknown>) => String(p["kind"] ?? p["party_type"] ?? "");
  return {
    invoices: invoices as unknown as NonNullable<SnapshotForDb["invoices"]>,
    invoice_items: items,
    customers: parties.filter((p) => kindOf(p) !== "supplier") as unknown as NonNullable<SnapshotForDb["customers"]>,
    suppliers: parties.filter((p) => kindOf(p) === "supplier") as unknown as NonNullable<SnapshotForDb["suppliers"]>,
    payments: payments as unknown as NonNullable<SnapshotForDb["payments"]>,
    products: products as unknown as NonNullable<SnapshotForDb["products"]>,
  };
}

function answers(oldDb: Database, requests: VerifyRequest[]): unknown[] {
  return requests.map((req) => {
    const res = handleDbRequest(oldDb, req);
    if (!res.ok) throw new Error(`القراءة القديمة فشلت على ${req.kind}`);
    return res.value;
  });
}

/**
 * بينقل البيانات من القاعدة القديمة للمحرك الأصلي ويتأكد إن كل رقم زي ما هو.
 * `backup` لازم ترجّع true بعد ما النسخة تتكتب فعلاً؛ لو رجّعت false مفيش ترحيل بيبدأ.
 */
export async function migrateToNative(
  oldDb: Database,
  fresh: DbDriver,
  backup: () => Promise<boolean>,
): Promise<MigrationResult> {
  const kept = await backup().catch(() => false);
  if (!kept) return { ok: false, step: "backup", reason: "النسخة الاحتياطية ما اتكتبتش" };

  let snapshot: SnapshotForDb;
  let before: unknown[];
  try {
    snapshot = readSnapshotFromSqlJs(oldDb);
    before = answers(oldDb, VERIFY_REQUESTS);
  } catch (e) {
    return { ok: false, step: "copy", reason: String((e as Error)?.message ?? e) };
  }

  try {
    await fresh.init(snapshot);
  } catch (e) {
    await fresh.close().catch(() => undefined);
    return { ok: false, step: "copy", reason: String((e as Error)?.message ?? e) };
  }

  try {
    for (let i = 0; i < VERIFY_REQUESTS.length; i += 1) {
      const got = await fresh.request(VERIFY_REQUESTS[i]!);
      if (JSON.stringify(got) !== JSON.stringify(before[i])) {
        await fresh.close().catch(() => undefined);
        return { ok: false, step: "verify", reason: `الرقم اختلف في ${VERIFY_REQUESTS[i]!.kind}` };
      }
    }
  } catch (e) {
    await fresh.close().catch(() => undefined);
    return { ok: false, step: "verify", reason: String((e as Error)?.message ?? e) };
  }

  return { ok: true, checked: VERIFY_REQUESTS.length };
}
