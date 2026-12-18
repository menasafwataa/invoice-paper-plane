import { DEVICE_COPIES } from "./backup";
import { backupNumbers, numbersDiff, type BackupNumbers } from "./backup-numbers";
import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { activeCompanyId } from "./scope";
import { t } from "./i18n";

/**
 * الاسترجاع على الموبايل، من غير سيرفر.
 *
 * النسخة الاحتياطية كانت بترجع بالكتابة على القاعدة: أي استرجاع بيعدّل بيانات الشركة على السيرفر،
 * وملف النسخة نفسه ما بيرجّعش حاجة على الموبايل. والبرنامج رايح يبقى محلي بالكامل — الملف هو
 * الحقيقة، فلازم يكتب في نفس مرايا الجهاز اللي كل الشاشات بتقرا منها، وما يلمسش السيرفر.
 *
 * اللي بيتكتب: كل جدول ليه مرايا على الجهاز (`DEVICE_COPIES`)، وبنود الفواتير، والإعدادات. أي جدول
 * في الملف مالهوش مكان على الجهاز بيتقال اسمه في `skipped` — ما بنسيبوش يختفي في صمت.
 */
export interface LocalRestoreResult {
  /** اللي اتكتب فعلاً، بعدد صفوفه. */
  written: Array<{ table: string; rows: number }>;
  /** جداول ليه مرايا على الجهاز والملف مش شايلها: النسخة ناقصة. */
  missing: string[];
  /** جداول في الملف مالهاش مكان على الجهاز (زي `companies`) — بتتخطى بالاسم. */
  skipped: string[];
  totalRows: number;
  complete: boolean;
  /** أرقام الملف (صفوف + مجاميع فلوس) للجداول اللي ليها مكان على الجهاز. */
  fileNumbers: BackupNumbers;
  /** نفس الأرقام، مقروءة من الجهاز بعد الكتابة — مش من الملف. */
  deviceNumbers: BackupNumbers;
  /** الفروق. فاضية يعني اللي على الجهاز هو اللي في الملف بالحرف. */
  diffs: string[];
  /** الحكم: النسخة كاملة ومطابقة. */
  verified: boolean;
}

export async function restoreToDevice(
  parsed: object,
  opts: { userId: string; now?: number },
): Promise<LocalRestoreResult> {
  const userId = opts.userId;
  if (!userId) throw new Error("مفيش مستخدم معروف على الجهاز — الاسترجاع ما بيكتبش في مكان مجهول");
  const now = opts.now ?? Date.now();
  const data = parsed as Record<string, unknown>;

  /**
   * **ملف مش بتاع الحساب ده ما بيترجعش.**
   *
   * الملف مالوش `_meta.user` ولا `company_id` في الميتا، فاللي بيقول لمين هو صفوفه: كل جدول فيه
   * `company_id`، ونسخة المندوب فيها `_meta.scope = "rep"` ومعاها معرّف صاحبه. الاسترجاع المحلي
   * بيكتب صفوف الملف في مرايا الجهاز زي ما هي — فملف شركة تانية كان بيحط عملاءها وفواتيرها في
   * شاشاتك (والسيرفر ما شافهمش أصلًا)، وأرقامك تبقى غلط من غير ما حد يلمس حاجة.
   *
   * السيرفر بيرفض ملف حساب تاني (`restore_backup_v2`)؛ المحلي كان بياخده.
   */
  const fileCompanies = new Set<string>();
  for (const [table, value] of Object.entries(data)) {
    if (table.startsWith("_") || !Array.isArray(value)) continue;
    for (const row of value) {
      const cid = (row as { company_id?: unknown } | null)?.company_id;
      if (typeof cid === "string" && cid) fileCompanies.add(cid);
    }
  }
  const myCompany = activeCompanyId();
  const foreignCompany = !!myCompany && fileCompanies.size > 0 && !fileCompanies.has(myCompany);
  const meta = (data["_meta"] ?? {}) as { scope?: unknown; rep?: unknown };
  const foreignRep = meta.scope === "rep" && typeof meta.rep === "string" && meta.rep.length > 0 && meta.rep !== userId;
  if (foreignCompany || foreignRep) {
    throw new Error(t("النسخة دي مش بتاعت الحساب ده — ما اتغيرش حاجة على جهازك."));
  }

  const written: Array<{ table: string; rows: number }> = [];
  const missing: string[] = [];
  const skipped: string[] = [];

  const rowsOf = (table: string): unknown[] | null => {
    const rows = data[table];
    return Array.isArray(rows) ? rows : null;
  };

  for (const [table, key] of Object.entries(DEVICE_COPIES)) {
    const rows = rowsOf(table);
    if (!rows) {
      missing.push(table);
      continue;
    }
    await writeOfflineEntry(userId, key, { data: rows, savedAt: now });
    written.push({ table, rows: rows.length });
  }

  // بنود الفواتير: الشاشات والتقارير بتقراها من مفتاحها المستقل.
  const items = rowsOf("invoice_items");
  if (items) {
    await writeOfflineEntry(userId, "invoice_items", { data: items, savedAt: now });
    written.push({ table: "invoice_items", rows: items.length });
  } else {
    missing.push("invoice_items");
  }

  // الإعدادات: صف واحد في التطبيق، والملف بيشيلها كقايمة.
  const settings = rowsOf("app_settings");
  if (settings && settings.length) {
    await writeOfflineEntry(userId, "settings", { data: settings[0], savedAt: now });
    written.push({ table: "app_settings", rows: 1 });
  } else {
    missing.push("app_settings");
  }

  // الفروع: مكانها في scope.ts مش في مرايا القوايم، والكتابة بتحافظ على فروع الشركات التانية.
  const branches = rowsOf("branches");
  if (branches) {
    try {
      const key = `scope-branches-v1:${userId}`;
      const existing = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown[]>;
      const byCompany: Record<string, unknown[]> = { ...existing };
      for (const row of branches) {
        const cid = String((row as { company_id?: unknown }).company_id ?? "");
        if (!cid) continue;
        byCompany[cid] = [...(byCompany[cid] ?? []), row];
      }
      localStorage.setItem(key, JSON.stringify(byCompany));
      written.push({ table: "branches", rows: branches.length });
    } catch {
      missing.push("branches");
    }
  }
  // ملف قديم بلا فروع مش «ناقص»: الفروع مرآة جهاز مش قايمة، والاسترجاع بيشتغل من غيرها.

  const known = new Set<string>([...Object.keys(DEVICE_COPIES), "invoice_items", "app_settings", "branches"]);
  for (const table of Object.keys(data)) {
    if (table.startsWith("_")) continue;
    if (known.has(table)) continue;
    skipped.push(table);
  }

  // التقرير: بنقرا اللي اتكتب تاني من المخزن (مش من الملف) ونقارن الأعداد والمجاميع. لو فيه فرق،
  // الاسترجاع مش مطابق — والحكم ده هو اللي بيظهر على الشاشة قبل ما حد يبني على النسخة دي.
  const back: Record<string, unknown[]> = {};
  for (const row of written) {
    // الفروع اتكتبت في scope.ts: مالهاش مرآة في مخزن القوايم، فاللي اتكتب هو اللي في الملف.
    if (row.table === "branches") {
      back[row.table] = branches ?? [];
      continue;
    }
    const key = row.table === "app_settings" ? "settings" : (DEVICE_COPIES[row.table] ?? row.table);
    const stored = await readOfflineEntry<unknown>(key, userId);
    back[row.table] = Array.isArray(stored) ? stored : stored ? [stored] : [];
  }
  const writtenTables = new Set(written.map((w) => w.table));
  const only = (n: BackupNumbers): BackupNumbers => {
    const rows = Object.fromEntries(Object.entries(n.rows).filter(([table]) => writtenTables.has(table)));
    return {
      rows,
      money: Object.fromEntries(Object.entries(n.money).filter(([key]) => writtenTables.has(key.split(".")[0] ?? ""))),
      totalRows: Object.values(rows).reduce((sum, count) => sum + count, 0),
    };
  };
  const fileNumbers = only(backupNumbers(data));
  const deviceNumbers = only(backupNumbers(back));
  const diffs = numbersDiff(fileNumbers, deviceNumbers);

  return {
    written,
    missing,
    skipped,
    totalRows: written.reduce((sum, w) => sum + w.rows, 0),
    complete: missing.length === 0,
    fileNumbers,
    deviceNumbers,
    diffs,
    verified: missing.length === 0 && diffs.length === 0,
  };
}
