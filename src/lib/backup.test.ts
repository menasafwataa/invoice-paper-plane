import { Blob as NodeBlob } from "node:buffer";
// jsdom's Blob has no stream(); the browser's does.
globalThis.Blob = NodeBlob as unknown as typeof Blob;
// jsdom's File has no arrayBuffer(); Node's Blob does, so the picked-file path is tested on it.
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

const uploads: Array<{ path: string }> = [];
const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
// restore_backup_v2 arrives with a migration; until he runs it the function is missing.
let v2Missing = false;
// restore_extra_v2 is the same story: until it is run, only the old count comes back.
let extraV2Missing = false;
// The function is there but its body is broken — the production case that lost a warehouse silently.
let v2Broken = false;
// What the database could not write at all, in its own words.
let extraErrors: Record<string, string> = {};
let extraLost: Record<string, number> = {};
let extraReasons: Record<string, string> = {};
// A page that dies mid-read (timeout, dropped connection) and a table this account does not have.
let failingTable: string | null = null;
let missingOnAccount: string | null = null;
// The check that asks «did the file's rows land?» cannot be made (a read that failed).
let landedCheckFails = false;
// The database wrote nothing at all — every row was already there.
let nothingWritten = false;

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    // The phone keeps the lists it shows; these are what a backup taken in the street can still read.
    readOfflineEntry: vi.fn(async (key: string) =>
      key === "products" ? [{ id: "p-device", name: "صنف من الموبايل" }] : undefined,
    ),
    readLinesMirror: vi.fn(async () => undefined),
    // **`lastUserId` لازم تكون في الموك** (٣٠ ديسمبر ٢٠٢٦، عيب #8): `deviceRows` بتقراها في أول سطر
    // لكل جدول، فالموك الناقص كان بيرمي عند أول جدول بيرجع من الجهاز — فـ`products` كانت تطلع
    // «ناقصة» بدل ما تيجي من الموبايل، والتست يفشل بسبب الموك مش بسبب الكود.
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

vi.mock("@/lib/backup.functions", () => ({
  listLegacyBackups: vi.fn(async () => {
    throw new Error("no hosted server");
  }),
  loadLegacyBackup: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const rows = (t: string) => (t === "products" ? [{ id: "p1", name: "صنف" }] : []);
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: (t: string) => ({
      select: () => ({
        order: () => ({
          range: async () => {
            // A dropped page: the whole backup has to stop, not carry on short a table.
            if (failingTable === t) throw new Error("canceling statement due to statement timeout");
            if (missingOnAccount === t) return { data: null, error: { message: `relation "public.${t}" does not exist` } };
            return { data: rows(t), error: null };
          },
        }),
        limit: async () => ({ data: rows(t), error: null }),
        maybeSingle: async () => ({ data: { store_name: "x", currency_code: "EGP", app_pin_hash: "hash" }, error: null }),
        // `invoiceNumbersOnAccount` / `paymentsOnAccount` / `paymentIdsOnAccount` / `noneOfTheFileLanded`
        // بيسألوا `.in()` — الشكل اللي الكود بيستدعيه فعلًا، مش شكل مختصر.
        in: (column: string, values: string[]) => {
          const answer = (async () => {
            if (landedCheckFails) return { data: null, error: { message: "network request failed" } };
            if (column === "number") return { data: [], error: null };
            if (t === "payments") return { data: [], error: null };
            return { data: values.map((id) => ({ id })), error: null };
          })();
          return Object.assign(answer, { order: () => ({ range: async () => ({ data: [], error: null }) }) });
        },
      }),
    }),
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push({ path });
          return { error: null };
        },
        list: async () => ({
          data: [{ name: "sales-backup-2026-12-04T10-00-00-000Z.json.gz", created_at: "2026-12-04T10:00:00Z", metadata: { size: 5 } }],
          error: null,
        }),
        remove: async () => ({ error: null }),
        download: async () => ({ data: null, error: { message: "not here" } }),
      }),
    },
    rpc(this: unknown, fn: string, args: Record<string, unknown>) {
      if (this !== client) throw new Error("rpc called detached");
      if (fn !== "ensure_my_company") rpcs.push({ fn, args });
      if (fn === "restore_backup_v2") {
        if (v2Broken) return Promise.resolve({ data: null, error: { message: "column m.id does not exist", code: "42703" } });
        return Promise.resolve(
          v2Missing
            ? { data: null, error: { message: "Could not find the function public.restore_backup_v2" } }
            : { data: { total: nothingWritten ? 0 : 5, skipped: { invoices: 1 } }, error: null },
        );
      }
      if (fn === "restore_extra_v2") {
        return Promise.resolve(
          extraV2Missing
            ? { data: null, error: { message: "Could not find the function public.restore_extra_v2" } }
            : {
                data: {
                  applied: { cheques: 2 },
                  applied_total: 2,
                  already_there: {},
                  lost: extraLost,
                  reasons: extraReasons,
                  errors: extraErrors,
                },
                error: null,
              },
        );
      }
      const n = fn === "restore_backup" ? 3 : fn === "restore_extra" ? 2 : null;
      return Promise.resolve({ data: n ?? { incoming: { products: 1 }, current: {} }, error: null });
    },
  };
  return { supabase: client };
});

import { BackupIncompleteError, backupFile, buildBackup, listCloudBackups, previewRestore, readBackupFile, readCloudBackup, restoreBackup, restoreIsClean, restoreLineFor, restoreLosses, skippedTablesWarning, foreignCompanyWarning } from "./backup";

describe("backup in the app", () => {
  beforeEach(() => {
    uploads.length = 0;
    rpcs.length = 0;
    v2Missing = false;
    extraV2Missing = false;
    extraLost = {};
    extraReasons = {};
    failingTable = null;
    missingOnAccount = null;
    landedCheckFails = false;
    nothingWritten = false;
  });

  it("builds the file with every table and the settings, and never uploads it", async () => {
    const backup = await buildBackup();
    // The seven core tables are always there; the extras are read too, one table at a time.
    for (const t of [
      "products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses",
      "cheques", "quotations", "orders", "wanted_items", "member_targets", "activity_log",
      "company_members", "activation_requests", "companies",
    ]) {
      expect(Object.keys(backup)).toContain(t);
    }
    expect(Object.keys(backup)).toContain("app_settings");
    // The PIN hash never travels, even though the settings row carries it.
    expect((backup["app_settings"] as Record<string, unknown>[])[0]).toEqual({ store_name: "x", currency_code: "EGP" });
    expect((backup["_meta"] as { version: number }).version).toBe(4);
    expect((backup["products"] as unknown[])[0]).toEqual({ id: "p1", name: "صنف" });

    const { file, skipped } = await backupFile();
    expect(file.name).toMatch(/^sales-backup-.+\.json\.gz$/);
    expect(file.size).toBeGreaterThan(0);
    expect(skipped).toEqual([]);
    expect(uploads).toHaveLength(0);

    // What the share sheet sends is exactly what a restore reads back.
    const back = (await readBackupFile(file)) as { products: unknown[] };
    expect(back["products"]).toEqual([{ id: "p1", name: "صنف" }]);
  });

  it("takes what the phone has when the connection is gone, and names what came from it", async () => {
    failingTable = "products";
    const result = await backupFile();
    expect(result.device).toContain("products");
    expect(result.complete).toBe(false);
    const body = (await readBackupFile(result.file)) as {
      products: Array<{ id: string }>;
      _meta: { device: string[]; complete: boolean };
    };
    expect(body.products).toEqual([{ id: "p-device", name: "صنف من الموبايل" }]);
    expect(body._meta.device).toContain("products");
    expect(body._meta.complete).toBe(false);
  });

  it("says the copy is short instead of writing a quiet, complete-looking file", async () => {
    failingTable = "invoice_items";
    const result = await backupFile();
    // Nothing on the phone holds those lines, so the file is short - and it says so in its name,
    // in its meta, and through the flag the screen uses to refuse saving it over a good copy.
    expect(result.missing).toContain("invoice_items");
    expect(result.complete).toBe(false);
    expect(result.file.name).toContain("-partial");
    const body = (await readBackupFile(result.file)) as {
      invoice_items?: unknown;
      _meta: { missing: string[]; complete: boolean };
    };
    expect(body.invoice_items).toBeUndefined();
    expect(body._meta.missing).toContain("invoice_items");
    expect(body._meta.complete).toBe(false);
    expect(uploads).toHaveLength(0);
  });

  it("skips a table the account does not have and names it on the screen", async () => {
    missingOnAccount = "cheques";
    const { file, skipped } = await backupFile();
    expect(skipped).toEqual(["cheques"]);
    expect(file.size).toBeGreaterThan(0);
    // The words the screen show name the missing table in the shop owner's words; nothing is skipped silently.
    expect(skippedTablesWarning(skipped)).toContain("الشيكات");
    expect(skippedTablesWarning([])).toBeNull();
  });

  it("reads a plain json backup the user picked, and refuses rubbish", async () => {
    const plain = new File([JSON.stringify({ products: [{ id: "x" }] })], "sales-backup-2026-12-05.json", { type: "application/json" });
    expect(((await readBackupFile(plain)) as { products: unknown[] }).products).toEqual([{ id: "x" }]);
    const bad = new File(["not json"], "notes.txt", { type: "text/plain" });
    await expect(readBackupFile(bad)).rejects.toThrow();
  });

  it("previews and restores from the parsed file itself", async () => {
    const p = await previewRestore({ products: [{ id: "p1" }] });
    expect(p.incoming["products"]).toBe(1);
    expect(rpcs[0]!.fn).toBe("restore_backup_preview");
    expect((rpcs[0]!.args["p_data"] as { products: unknown[] }).products).toEqual([{ id: "p1" }]);
    // The full restore says what went in and what it skipped (a colliding invoice number).
    const back = await restoreBackup({ invoices: [{ id: "i1" }], cheques: [{ id: "c1" }] });
    expect(back.restored).toBe(7);
    expect(back.skipped).toEqual({ invoices: 1 });
    expect(rpcs[1]!.fn).toBe("restore_backup_v2");
    // restore_extra_v2 is asked for too; the mock answers, so the counts add up.
    expect(rpcs.map((r) => r.fn)).toContain("restore_extra_v2");
    expect(back.lost).toEqual({});
  });

  it("says which tables did not come back, and why, instead of reporting a clean restore", async () => {
    extraLost = { product_stock: 3, stock_transfers: 1 };
    extraReasons = { product_stock: "المخزن بتاع 3 صنف مش موجود في الحساب ده" };
    const back = await restoreBackup({ invoices: [{ id: "i1" }], cheques: [{ id: "c1" }] });
    expect(back.lost).toEqual({ product_stock: 3, stock_transfers: 1 });
    expect(back.lostReasons["product_stock"]).toContain("مش موجود");
    // The screen reads these lines: Arabic name, the count, and the reason the database gave.
    expect(restoreLosses(back)).toEqual([
      { table: "product_stock", label: "أرصدة المخازن", rows: 3, reason: "المخزن بتاع 3 صنف مش موجود في الحساب ده" },
      { table: "stock_transfers", label: "التحويلات بين المخازن", rows: 1, reason: null },
    ]);
  });

  it("reads what the database could not write at all, and never calls that clean", async () => {
    // The half that has no count: the database refused the table outright. It must reach the screen
    // with its own words, and the restore must not read as a success.
    extraErrors = { product_stock: 'column "id" does not exist' };
    const back = await restoreBackup({ invoices: [{ id: "i1" }], cheques: [{ id: "c1" }] });
    expect(back.errors).toEqual({ product_stock: 'column "id" does not exist' });
    expect(restoreLosses(back)).toEqual([
      { table: "product_stock", label: "أرصدة المخازن", rows: 0, reason: 'column "id" does not exist' },
    ]);
    expect(restoreIsClean(back)).toBe(false);
    extraErrors = {};
  });

  it("calls a restore clean only when nothing is missing and nothing failed", async () => {
    const clean = await restoreBackup({ invoices: [{ id: "i1" }] });
    expect(restoreLosses(clean)).toEqual([]);
    expect(restoreIsClean(clean)).toBe(true);
  });

  it("a check that could not run is «مش متأكد», never «موجود بالفعل»", async () => {
    // الفحص اللي بيقول إن صفوف الملف وصلت ما اتنفذش (قراءة فشلت)، والقاعدة ما كتبتش ولا صف.
    // الكود القديم كان بياخد الفرع المتفائل فيقول للمستخدم إن النسخة «موجودة على الحساب بالفعل»
    // والبرنامج فاضي (٢٠ ديسمبر ٢٠٢٦).
    landedCheckFails = true;
    nothingWritten = true;
    const unsure = await restoreBackup({ invoices: [{ id: "i1" }] });
    expect(unsure.warning ?? "").not.toMatch(/بالفعل/);
    expect(unsure.warning ?? "").toMatch(/نتأكد/);
    expect(unsure.reportUnavailable).toBe(true);
    expect(restoreIsClean(unsure)).toBe(false);

    // والسلوك اللي قبل التغيير لسه شغال: الفحص نجح ⇒ «تم» من غير تحذير.
    landedCheckFails = false;
    nothingWritten = false;
    const clean = await restoreBackup({ invoices: [{ id: "i1" }] });
    expect(clean.warning).toBeUndefined();
    expect(restoreIsClean(clean)).toBe(true);
  });

  it("ملف من شركة تانية بيتقال قبل الاسترجاع، مش يترجع في صمت", () => {
    // الرقم في الملف من الشركة اللي كانت مفتوحة وقت النسخ، والاسترجاع بيكتب في المفتوحة وقتها.
    const file = (company?: string) => ({ _meta: company ? { company_id: company } : {} });
    expect(foreignCompanyWarning(file("company-a"), "company-b")).toMatch(/شركة تانية/);
    // نفس الشركة: مفيش كلام.
    expect(foreignCompanyWarning(file("company-a"), "company-a")).toBeNull();
    // ملف قديم مالوش شركة: مفيش كلام (مش هنخوّف على حاجة مش عارفينها).
    expect(foreignCompanyWarning(file(), "company-b")).toBeNull();
    // الشركة الحالية لسه ما اتحلدتش: مفيش كلام.
    expect(foreignCompanyWarning(file("company-a"), null)).toBeNull();
  });

  it("الجملة اللي تتقال للمستخدم بتفرّق بين «مفيش تقرير» و«فيه صف ضاع»", () => {
    const base = { restored: 5, extra: 0, skipped: {}, merged: {}, lost: {}, lostReasons: {}, errors: {} };
    // استرجاع نضيف: «تم».
    expect(restoreLineFor({ ...base })).toBe("clean");
    // السيرفر رد بعدد من غير تقرير: مفيش ولا صف متسجل إنه ضاع — ممنوع تتقال «فيه حاجات مارجعتش».
    expect(restoreLineFor({ ...base, reportUnavailable: true })).toBe("no-report");
    // صفوف متسجلة إنها ضاعت ولها عدد: الجملة تقول الرقم.
    expect(restoreLineFor({ ...base, lost: { cheques: 3 } })).toBe("lost-count");
    // جدول السيرفر ما قدرش يكتبه خالص: مفيش عدد، فالجملة تقول «فيه حاجات».
    expect(restoreLineFor({ ...base, errors: { warehouses: "permission denied" } })).toBe("lost-some");
  });

  it("takes the old count when the new restore function has not been run yet", async () => {
    extraV2Missing = true;
    const back = await restoreBackup({ invoices: [{ id: "i1" }], cheques: [{ id: "c1" }] });
    expect(back.restored).toBe(7);
    // An old function answers with a number alone: nothing is claimed lost, because nothing is known.
    expect(back.lost).toEqual({});
    expect(rpcs.map((r) => r.fn)).toEqual(["restore_backup_v2", "restore_extra_v2", "restore_extra"]);
  });

  it("stops instead of falling back when the restore function is there but broken", async () => {
    // A column that does not exist inside restore_backup_v2 is not a missing migration. Falling back
    // to the old count-only function restores half a backup and reports success: that is how a
    // warehouse went missing in production with nobody told.
    v2Broken = true;
    await expect(restoreBackup({ invoices: [{ id: "i1" }], warehouses: [{ id: "w1" }] })).rejects.toThrow(/m\.id/);
    expect(rpcs.map((r) => r.fn)).toEqual(["restore_backup_v2"]);
    v2Broken = false;
  });

  it("says the report is missing when the old function answered", async () => {
    v2Missing = true;
    const back = await restoreBackup({ invoices: [{ id: "i1" }], cheques: [{ id: "c1" }] });
    // The count came back and nothing is claimed lost — but the screen must not read like a clean
    // restore, because the database never said what it could not take.
    expect(back.lost).toEqual({});
    expect(back.reportUnavailable).toBe(true);
  });

  it("still restores through the old function when the migration has not been run", async () => {
    v2Missing = true;
    const back = await restoreBackup({ invoices: [{ id: "i1" }], cheques: [{ id: "c1" }] });
    expect(back.restored).toBe(5);
    expect(back.skipped).toEqual({});
    expect(rpcs.map((r) => r.fn)).toEqual(["restore_backup_v2", "restore_backup", "restore_extra_v2"]);
  });

  it("still lists the copies made before, marked as on the account", async () => {
    const files = await listCloudBackups();
    expect(files).toHaveLength(1);
    expect(files[0]!.size).toBe(5);
    expect(files[0]!.where).toBe("account");
  });

  it("refuses a file id that is not a backup name", async () => {
    await expect(readCloudBackup("../other/x")).rejects.toThrow();
  });
});

describe("restore failure reason and duplicate names", () => {
  it("names the reason instead of a generic line", async () => {
    const { restoreFailureReason } = await import("./backup");
    expect(restoreFailureReason(new Error("only the owner or a manager can restore a backup"))).toContain("مالك");
    expect(restoreFailureReason(new Error('duplicate key value violates unique constraint "products_company_name_uidx"'))).toContain("اسم مكرر");
    // **متصل ولا مقطوع؟** الرسالة بتفرق (١٩ ديسمبر ٢٠٢٦): متصل ⇒ «السيرفر ما ردّش»، أوفلاين ⇒
    // «مفيش اتصال بالنت». اللي بيتأكد هنا إن السبب مكتوب مش «سبب غير معروف».
    expect(restoreFailureReason(new Error("Failed to fetch"))).toMatch(/النت|السيرفر ما ردّش/);
  });
  it("folds a duplicate name into the one that has it and re-points what used it", async () => {
    const { mergeDuplicateNames } = await import("./backup");
    const { data, merged } = mergeDuplicateNames(
      {
        customers: [{ id: "c1", name: "محمود " }, { id: "c2", name: "محمود" }, { id: "c3", name: "علي" }],
        invoices: [{ id: "i1", party_id: "c2" }, { id: "i2", party_id: "c3" }],
      },
      { products: new Map(), customers: new Map(), suppliers: new Map() },
    );
    expect(merged["customers"]).toBe(1);
    expect((data["customers"] as unknown[]).length).toBe(2);
    expect((data["invoices"] as Array<{ party_id: string }>)[0]!.party_id).toBe("c1");
    expect((data["invoices"] as Array<{ party_id: string }>)[1]!.party_id).toBe("c3");
  });
});

describe("restore in steps", () => {
  it("cuts a big file into calls that depend on each other in order", async () => {
    const { restoreSteps } = await import("./backup");
    const inv = Array.from({ length: 1200 }, (_, i) => ({ id: `i${i}` }));
    const steps = restoreSteps({ products: [{ id: "p" }], customers: [{ id: "c" }], invoices: inv, invoice_items: [{ id: "x" }], warehouses: [{ id: "w" }] });
    const labels = steps.map((s) => s.label);
    expect(labels[0]).toContain("المخازن");
    expect(labels.filter((l) => l.startsWith("الفواتير"))).toHaveLength(3);
    expect(labels.findIndex((l) => l.startsWith("الأصناف"))).toBeLessThan(labels.findIndex((l) => l.startsWith("العملاء")));
    expect(labels.findIndex((l) => l.startsWith("العملاء"))).toBeLessThan(labels.findIndex((l) => l.startsWith("الفواتير")));
    expect(labels.findIndex((l) => l.startsWith("الفواتير"))).toBeLessThan(labels.findIndex((l) => l.startsWith("بنود")));
    expect(steps.filter((s) => s.owns.includes("invoices")).every((s) => (s.payload["invoices"] as unknown[]).length <= 500)).toBe(true);
  });
});
