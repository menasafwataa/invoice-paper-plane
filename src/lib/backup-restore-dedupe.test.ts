import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الاسترجاع فوق داتا موجودة كان بيضاعف السندات.**
 *
 * الفاتورة بتتصادم برقمها فبتتخطى، والسند مالوش رقم فبيتكتب تاني فوق اللي موجود: حساب فيه
 * ٤ سندات (−٥٠٠) بيستقبل نسخة فيها نفس الأرقام بـ ٤ سندات تانية (−١٢٠٠) → ٨ سندات و−١٧٠٠.
 *
 * الاختبار ده بيشغّل `restoreBackup` الحقيقي على حساب محاكي (نفس شكل القاعدة: الفاتورة بتتصادم
 * برقمها والسند بمعرّفه)، والأرقام اللي بيقيسها هي اللي على الحساب بعد الاسترجاع — قبل وبعد.
 */

type Row = Record<string, unknown>;

// جهاز التست ده بيحاكي «النسخة على الجهاز» كقوايم جدول لكل اسم. القراءة بتمر من `tbl()` عشان
// `noUncheckedIndexedAccess` ما يخلّيش كل سطر محتاج `!`، والقايمة بترجع نوعها الحقيقي.
const account: Record<string, Row[]> = {};
const tbl = (k: string): Row[] => account[k] ?? (account[k] = []);
const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
let missingSteps: string[] = [];
// قراءة الحساب نفسها بتفشل (شبكة، RLS، مهلة) — الحالة اللي ما ينفعش فيها نشيل صف.
let readFails = false;

const reset = () => {
  for (const k of Object.keys(account)) delete account[k];
  for (const t of ["products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses", "branches", "activity_log", "notifications"]) account[t] = [];
  rpcCalls.length = 0;
  missingSteps = [];
  readFails = false;
};

class Query {
  private filters: Array<(r: Row) => boolean> = [];
  private orderBy: string | null = null;
  private from = 0;
  private to = Number.POSITIVE_INFINITY;
  private head = false;
  private single = false;
  constructor(private table: string) {}
  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (opts?.head) this.head = true;
    return this;
  }
  order(col: string) {
    this.orderBy = col;
    return this;
  }
  range(a: number, b: number) {
    this.from = a;
    this.to = b;
    return this;
  }
  limit(n: number) {
    this.to = n - 1;
    return this;
  }
  in(col: string, values: unknown[]) {
    const set = new Set(values.map((v) => String(v)));
    this.filters.push((r) => set.has(String(r[col])));
    return this;
  }
  eq(col: string, value: unknown) {
    this.filters.push((r) => String(r[col]) === String(value));
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  private rows(): Row[] {
    let rows = (account[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)));
    if (this.orderBy) {
      const key = this.orderBy;
      rows = [...rows].sort((a, b) => String(a[key] ?? "").localeCompare(String(b[key] ?? "")));
    }
    return rows;
  }
  then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
    try {
      if (readFails && this.table === "payments") {
        return Promise.resolve(resolve({ data: null, error: { message: "canceling statement due to statement timeout" } }));
      }
      const rows = this.rows();
      if (this.head) return Promise.resolve(resolve({ count: rows.length, data: null, error: null }));
      if (this.single) return Promise.resolve(resolve({ data: rows[0] ?? null, error: null }));
      return Promise.resolve(resolve({ data: rows.slice(this.from, this.to + 1), error: null }));
    } catch (e) {
      return reject ? Promise.resolve(reject(e)) : Promise.reject(e);
    }
  }
}

function insertRows(table: string, rows: Row[]): number {
  let added = 0;
  for (const row of rows) {
    const list = (account[table] ??= []);
    // القاعدة: الفاتورة بتتصادم بمعرّفها **وبرقمها**، والباقي بمعرّفه.
    const clash = list.some(
      (x) =>
        (row["id"] !== undefined && String(x["id"]) === String(row["id"])) ||
        (table === "invoices" && row["number"] !== undefined && String(x["number"]) === String(row["number"])),
    );
    if (clash) continue;
    list.push({ ...row });
    added += 1;
  }
  return added;
}

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => undefined),
    readLinesMirror: vi.fn(async () => undefined),
    lastUserId: vi.fn(async () => "u1"),
    readQueue: vi.fn(async () => []),
    readWrites: vi.fn(async () => []),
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

vi.mock("@/lib/backup.functions", () => ({ listLegacyBackups: vi.fn(async () => []), loadLegacyBackup: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: (table: string) => new Query(table),
    rpc(fn: string, args: Record<string, unknown>) {
      if (this !== client) throw new Error("rpc called detached");
      if (fn !== "ensure_my_company") rpcCalls.push({ fn, args });
      if (missingSteps.includes(fn)) {
        return Promise.resolve({ data: null, error: { message: `Could not find the function public.${fn}` } });
      }
      if (fn === "restore_backup_v2") {
        const data = (args["p_data"] ?? {}) as Record<string, Row[]>;
        let total = 0;
        const skipped: Record<string, number> = {};
        for (const [table, rows] of Object.entries(data)) {
          if (!Array.isArray(rows)) continue;
          const added = insertRows(table, rows);
          total += added;
          if (added < rows.length) skipped[table] = rows.length - added;
        }
        return Promise.resolve({ data: { total, skipped }, error: null });
      }
      if (fn === "restore_extra_v2") {
        return Promise.resolve({ data: { applied: {}, applied_total: 0, lost: {}, reasons: {}, errors: {} }, error: null });
      }
      if (fn === "restore_document_branches") {
        // نفس اللي الدالة على القاعدة بتعمله: فرع الملف ← فرع الحساب بالاسم.
        const data = (args["p_data"] ?? {}) as Record<string, Row[]>;
        const branches = data["branches"] ?? [];
        const accountByName = new Map((tbl("branches") ?? []).map((b) => [String(b["name"]), String(b["id"])]));
        const fileNameById = new Map(branches.map((b) => [String(b["id"]), String(b["name"])]));
        let moved = 0;
        for (const table of ["invoices", "payments"]) {
          for (const row of data[table] ?? []) {
            const name = fileNameById.get(String(row["branch_id"]));
            const want = name ? accountByName.get(name) : undefined;
            const target = (account[table] ?? []).find((x) => String(x["id"]) === String(row["id"]));
            if (target && want && String(target["branch_id"]) !== want) {
              target["branch_id"] = want;
              moved += 1;
            }
          }
        }
        return Promise.resolve({ data: { invoices: moved, payments: 0, unmapped: 0, mapped: accountByName.size }, error: null });
      }
      if (fn === "restore_logs") {
        const data = (args["p_data"] ?? {}) as Record<string, Row[]>;
        const applied: Record<string, number> = {};
        for (const table of ["activity_log", "notifications"]) {
          const n = insertRows(table, data[table] ?? []);
          if (n > 0) applied[table] = n;
        }
        return Promise.resolve({ data: { applied, lost: {}, reasons: {} }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { supabase: client };
});

import { dropAlreadyThere, paymentKey, restoreBackup, restoreIsClean, restoreLosses } from "./backup";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2025, 10, 1);

/** فاتورة على الحساب. */
const invoice = (n: number, id: string, branch = "br-a"): Row => ({
  id,
  number: `ق-${String(n).padStart(5, "0")}`,
  invoice_type: "credit_sale",
  party_id: "c-1",
  party_name: "محمود",
  total: 100,
  paid_amount: 0,
  branch_id: branch,
  created_at: new Date(T0 + n * DAY).toISOString(),
});

/** سند: مالهوش رقم، فمعرّفه من اللي فيه. */
const voucher = (id: string, amount: number, day: number, notes = "تحصيل"): Row => ({
  id,
  party_type: "customer",
  party_id: "c-1",
  party_name: "محمود",
  amount,
  direction: amount >= 0 ? "in" : "out",
  method: "cash",
  reference: null,
  invoice_id: null,
  notes,
  branch_id: "br-a",
  created_at: new Date(T0 + day * DAY).toISOString(),
});

// الرصيد = مجموع مبالغ السندات زي ما هي: سند الصرف بيتخزن بالسالب (−١٠٠)، فالمجموع −٥٠٠.
// (`n - amount` كان بيرجّع +٥٠٠ على نفس الـfixture، والتست بيقارن بـ−٥٠٠.)
const balance = () => tbl("payments").reduce((n, p) => n + Number(p["amount"] ?? 0), 0);

describe("استرجاع نسخة فوق داتا موجودة", () => {
  beforeEach(reset);

  it("السندات ما بتتضاعفش: ٤ سندات تفضل ٤، والرصيد −٥٠٠ يفضل −٥٠٠", async () => {
    // الحساب: ٤ فواتير بأرقام ق-50001..4 و٤ سندات صرف بصافي −٥٠٠.
    for (let i = 1; i <= 4; i++) tbl("invoices").push(invoice(i, `inv-${i}`));
    tbl("payments").push(voucher("p-1", -100, 1), voucher("p-2", -100, 2), voucher("p-3", -100, 3), voucher("p-4", -200, 4));
    expect(tbl("payments")).toHaveLength(4);
    expect(balance()).toBe(-500);

    // النسخة: نفس أرقام الفواتير (زي أي دفتر قديم بيبدأ من ١) و٤ سندات تانية بصافي −١٢٠٠،
    // بمعرّفات من حساب تاني.
    const file = {
      invoices: [1, 2, 3, 4].map((i) => invoice(i, `file-inv-${i}`)),
      payments: [voucher("file-p-1", -300, 10), voucher("file-p-2", -300, 11), voucher("file-p-3", -300, 12), voucher("file-p-4", -300, 13)],
    };

    const result = await restoreBackup(file);
    // قبل الإصلاح: ٨ سندات و−١٧٠٠. بعد الإصلاح: الفواتير اتخطت برقمها، وسنداتها ما اتكتبتش لوحدها.
    expect(tbl("payments")).toHaveLength(4);
    expect(balance()).toBe(-500);
    expect(result.skipped["payments"]).toBe(4);
    expect(result.skipped["invoices"]).toBe(4);
    expect(result.restored).toBe(0);
    expect(result.warning).toContain("موجودة على الحساب بالفعل");
  });

  it("على حساب فاضي النسخة بتدخل كلها", async () => {
    const file = {
      invoices: [1, 2].map((i) => invoice(i, `file-inv-${i}`)),
      payments: [voucher("file-p-1", -300, 10), voucher("file-p-2", -200, 11)],
    };
    const result = await restoreBackup(file);
    expect(tbl("invoices")).toHaveLength(2);
    expect(tbl("payments")).toHaveLength(2);
    expect(balance()).toBe(-500);
    expect(result.skipped["payments"]).toBeUndefined();
    expect(result.restored).toBe(4);
  });

  it("سند مربوط بفاتورة اتخطت برقمها ما بيتكتبش لوحده", async () => {
    tbl("invoices").push(invoice(1, "inv-1"));
    const file = {
      invoices: [invoice(1, "file-inv-1"), invoice(2, "file-inv-2")],
      // السند الأول مربوط بالفاتورة اللي رقمها موجود (هتتخطى)، والتاني بالفاتورة الجديدة.
      payments: [{ ...voucher("file-p-1", -300, 10), invoice_id: "file-inv-1" }, { ...voucher("file-p-2", -200, 11), invoice_id: "file-inv-2" }],
    };
    await restoreBackup(file);
    expect(tbl("invoices").map((i) => i["number"])).toEqual(["ق-50001", "ق-50002"]);
    expect(tbl("payments").map((p) => p["id"])).toEqual(["file-p-2"]);
    expect(balance()).toBe(-200);
  });

  it("سند موجود بالفعل على الحساب بيتخطى بعدد مراته، والجديد بيدخل", async () => {
    tbl("customers").push({ id: "c-1", name: "محمود" });
    tbl("payments").push(voucher("p-1", -100, 1));
    const file = {
      // نفس السند (نفس الطرف والمبلغ واليوم) + سند تاني بنفس الشكل — ده حركة حقيقية تانية.
      payments: [voucher("file-p-1", -100, 1), voucher("file-p-2", -100, 1)],
      customers: [{ id: "c-1", name: "محمود" }],
    };
    await restoreBackup(file);
    expect(tbl("payments")).toHaveLength(2);
    expect(tbl("payments").map((p) => p["id"])).toEqual(["p-1", "file-p-2"]);
  });
});

describe("هوية السند", () => {
  // من غير العزل ده الحساب بيفضل شايل سندات التست اللي قبله، والدالة بتشيل سند صح — التست هو
  // اللي كان غلط مش الكود.
  beforeEach(reset);

  it("مفيش رقم: الهوية هي الطرف والمبلغ والاتجاه والطريقة واليوم والملاحظات", () => {
    const a = voucher("x", -100, 1);
    const b = voucher("y", -100, 1);
    // المعرّف مش داخل في الهوية، والتاريخ بيتقارن بلحظته مش بنصه.
    expect(paymentKey(a)).toBe(paymentKey(b));
    expect(paymentKey({ ...a, amount: -100.004 })).toBe(paymentKey(b));
    expect(paymentKey({ ...a, amount: -100.4 })).not.toBe(paymentKey(b));
    expect(paymentKey({ ...a, method: "instapay" })).not.toBe(paymentKey(b));
    expect(paymentKey({ ...a, created_at: new Date(T0 + 2 * DAY).toISOString() })).not.toBe(paymentKey(b));
  });

  it("حساب فاضي: مفيش سند بيتشال", async () => {
    const file = { payments: [voucher("p", -100, 1)] };
    const r = await dropAlreadyThere(file);
    expect(r?.dropped).toBe(0);
    expect(r?.data).toEqual(file);
  });

  it("لو قراءة الحساب فشلت: مفيش صف بيتشال (بترجع null بدل ما تشيل على العمياني)", async () => {
    // الحساب شايل سند بنفس الهوية، بس القراءة نفسها وقعت. مش عارفين، فما بنشيلش.
    tbl("payments").push(voucher("p-1", -100, 1));
    const file = { payments: [voucher("p", -100, 1)] };
    readFails = true;
    const r = await dropAlreadyThere(file);
    expect(r).toBeNull();
  });
});

describe("فرع كل مستند في الاسترجاع", () => {
  beforeEach(reset);

  it("فرع كل مستند بيرجع من اسم الفرع في النسخة", async () => {
    tbl("branches").push({ id: "br-main", company_id: "co", name: "الرئيسي", is_default: true });
    tbl("branches").push({ id: "br-2", company_id: "co", name: "فرع الجيزة", is_default: false });
    const file = {
      branches: [
        { id: "file-br-main", name: "الرئيسي" },
        { id: "file-br-2", name: "فرع الجيزة" },
      ],
      invoices: [invoice(1, "inv-1", "file-br-main"), invoice(2, "inv-2", "file-br-2")],
      payments: [voucher("p-1", -50, 1)],
    };
    await restoreBackup(file);
    expect(rpcCalls.some((c) => c.fn === "restore_document_branches")).toBe(true);
    // الفاتورة التانية رجعت على فرع الجيزة بتاع الحساب، مش على الفرع النشط.
    expect(tbl("invoices").find((i) => i["id"] === "inv-2")?.["branch_id"]).toBe("br-2");
  });

});

describe("سجل الحركة والإشعارات في الاسترجاع", () => {
  beforeEach(reset);

  it("سجل الحركة والإشعارات بيرجعوا، وما بيتبعتوش لـrestore_extra", async () => {
    const file = {
      activity_log: [{ id: 7, action: "create", entity: "invoices", entity_label: "x", created_at: new Date(T0).toISOString() }],
      notifications: [{ id: 9, kind: "invoice", message: "فاتورة كبيرة", created_at: new Date(T0).toISOString() }],
      // عروض أسعار عشان خطوة «الباقي» تتنادى ونشوف إن السجل مش رايح معاها.
      quotations: [{ id: "q-1", number: "Q-1", total: 10 }],
    };
    const result = await restoreBackup(file);
    expect(tbl("activity_log")).toHaveLength(1);
    expect(tbl("notifications")).toHaveLength(1);
    // ٣ صفوف: الحركة + الإشعار + عرض السعر. عرض السعر بيمشي في خطوة `restore_backup_v2`
    // (زي `expenses`)، فمش من `restore_extra_v2` — والرقم على الشاشة هو اللي اتكتب فعلاً.
    expect(tbl("quotations")).toHaveLength(1);
    expect(result.restored).toBe(3);
    const extra = rpcCalls.find((c) => c.fn === "restore_extra_v2");
    expect(extra).toBeTruthy();
    expect((extra!.args["p_data"] as Record<string, unknown>)["activity_log"]).toBeUndefined();
    expect((extra!.args["p_data"] as Record<string, unknown>)["notifications"]).toBeUndefined();
  });

  it("لو دالة السجل لسه ما اتنفذتش، الاسترجاع بيقول إنهم مارجعوش", async () => {
    missingSteps = ["restore_logs"];
    const file = { activity_log: [{ action: "create", entity: "invoices", created_at: new Date(T0).toISOString() }] };
    const result = await restoreBackup(file);
    // اسم الدالة بقى في الكونسول؛ اللي على الشاشة جملة عربي مفيهاش اسم دالة (٢٣ ديسمبر ٢٠٢٦).
    expect(result.errors["activity_log"]).toContain("مش متجهز");
    expect(result.errors["activity_log"]).not.toContain("restore_logs");
    expect(restoreIsClean(result)).toBe(false);
    expect(restoreLosses(result).map((l) => l.table)).toContain("activity_log");
  });
});
