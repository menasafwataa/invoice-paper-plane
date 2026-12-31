import { DEVICE_COPIES, fillRestoreKeysInPlace } from "./backup";
import { backupNumbers, numbersDiff, type BackupNumbers } from "./backup-numbers";
import {
  LOCAL_DATA_EPOCH,
  linesScopeKey,
  removeInvoiceDocumentsFor,
  removeOfflineEntriesByPrefix,
  removeOfflineEntry,
  stampCopyEpoch,
  storedDataEpoch,
  writeLinesMirror,
  writeOfflineEntriesBulk,
  writeOfflineEntry,
  readOfflineEntry,
} from "./offline-cache";
import { isLocalOnly } from "./local-only";
import type { Invoice } from "./types";
import { activeCompanyId, cacheScope } from "./scope";
import { t } from "./i18n";
import { isRealMovementRow } from "./stock-movements-derive";
import { deriveInvoiceMovements } from "./stock-movements-derive";
import { rememberRestoredCountTimes } from "./stock-count-times";
import {
  clearRestoreProgress,
  readRestoreProgress,
  restoreTables,
  restoreResultText,
  clearRestoreStarted,
  writeRestoreProgress,
  writeRestoreResult,
  type RestoreProgress,
} from "./restore-progress";
import { invalidateListMarks } from "./list-completeness";
import { raiseNumberFloor } from "./invoice-numbers";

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
  /**
   * **اللي ضاع فعلًا** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): جداول كان **في الملف** صفوف ليها وما نزلتش على
   * الجهاز. ده وحده اللي يمنع «كامل».
   */
  missing: string[];
  /**
   * **جداول الملف مش شايلها خالص** (٣٠ ديسمبر ٢٠٢٦): مش خسارة — الملف نفسه ناقص، ولازم تتقال بالاسم
   * عشان مينا يعرف إن نسخته ناقصة قبل ما يبني عليها. ما بتمنعش «كامل».
   */
  absentFromFile: string[];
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
  /**
   * **حركات مخزون مشتقة من الفواتير** (٢٤ ديسمبر ٢٠٢٦): الملف القديم مفيهوش `stock_movements`،
   * فبنشتقها من بنود الفواتير المستوردة. الرقم بيتقال للمستخدم — مش صفر بصمت.
   */
  movementsDerived?: number | undefined;
  /**
   * **صفوف حركة اتشالت في الاسترجاع** (٣١ ديسمبر ٢٠٢٦): نفس فلتر التصدير — صف بلا صنف ولا نوع
   * ولا كمية مش حركة. الرقم بيتقال، مش بيتشال في صمت.
   */
  movementsDropped?: number | undefined;
  /** صفوف غامضة (لها صنف ومفيهوش نوع) فضلت زي ما هي، وبتتعدّ لوحدها. */
  movementsAmbiguous?: number | undefined;
  /**
   * **اللي في الملف وما وصلش للجهاز، بالاسم والعدد** (٢٧ ديسمبر ٢٠٢٦).
   *
   * القياس على ملف مينا: `complete: true` و`verified: true` والحركات (٣٠٤ صف) مش على الجهاز — لأن
   * الجداول اللي الكتابة فيها فشلت كانت `continue` في السكوت، فما دخلتش `written` ولا `missing`.
   * القايمة دي بتتحسب من **القراءة الراجعة من المخزن** بعد كل كتابة، مش من متغير.
   */
  notLanded: Array<{ table: string; rows: number }>;
  /** جداول الكتابة فيها رمت خطأ (تخزين ممتلئ، مرآة مقفولة) — مش «تم». */
  failed: Array<{ table: string; rows: number }>;
  /** صفوف اتشالت في التنضيف المقصود (مكرر `product_stock`، حركة بلا صنف/كمية). */
  cleaned: Record<string, number>;
  /**
   * **الاستبدال مش الإضافة** (٢٨ ديسمبر ٢٠٢٦): صفوف مستندات اتكتبت من الملف (فاتورة + بنودها)،
   * وصفوف قديمة اتشالت قبلها. الأرقام دي هي اللي بتقول إن التصحيحات وصلت، مش الطمأنينة.
   */
  documentsWritten?: number;
  documentsDropped?: number;
  /**
   * **فواتير اتكتبت في مرآة البنود من الملف** (٢٨ ديسمبر ٢٠٢٦): دي اللي بتخلي فاتورة قديمة من غير
   * مفتاح `invoice:<id>` تفتح أوفلاين. صفر معناها الميرور ما اتكتبش، والقارئ مش هيشوف غير القوايم.
   */
  mirrorInvoices?: number | undefined;
}

/**
 * **كل صف مستورد بياخد مفاتيحه** (٢٥ ديسمبر ٢٠٢٦، قياس `b300` على vc315).
 *
 * الشاشة بتنادي `restoreToDevice`، مش `restoreBackup` — فإصلاحات `fillRestoreKeys`/`withKeys` في
 * `backup.ts` كانت في دالة تانية. المقاس على الجهاز: `created_at` MISSING ×٤ والسندات «٠» بعد
 * الاسترجاع. القاعدة: **الصف بيتكتب بمفاتيحه كاملة** — `created_at` (من وقت التصدير لو ناقص) و
 * `created_by` (مالكه = اللي بيسترجع)، و`branch_id` لو ناقص. صف بلا مالك مش بيظهر في أي قايمة
 * لما التصفية تكون شغالة، وصف بلا تاريخ مش بيترتب ولا بيتحسب.
 */
export function withRestoreKeys(file: Record<string, unknown>, userId: string): Record<string, unknown> {
  /**
   * **الصفوف بتتعدّل في مكانها** (٢٦ ديسمبر ٢٠٢٦): كانت بتنادي `fillRestoreKeys` (نسخة كاملة) وبعدين
   * تعمل `map({...})` تانية (نسخة تانية). على ملف ٤٣ ميجا ده OOM على موبايل مينا: البرنامج كان بيقفل
   * قبل ما يكتب أول جدول («٠ من ٢٣»).
   */
  return fillRestoreKeysInPlace(file, userId, false);
}

export async function restoreToDevice(
  parsed: object,
  opts: {
    userId: string;
    now?: number;
    only?: string[];
    label?: string;
    /** عدّاد الجداول للشاشة: (اللي خلص، الإجمالي، اسم الجدول الحالي). */
    onProgress?: (done: number, total: number, table: string) => void;
  },
): Promise<LocalRestoreResult> {
  const userId = opts.userId;
  if (!userId) throw new Error("مفيش مستخدم معروف على الجهاز — الاسترجاع ما بيكتبش في مكان مجهول");
  const now = opts.now ?? Date.now();
  let data = parsed as Record<string, unknown>;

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

  /**
   * **المفاتيح قبل أي كتابة** — `created_at` و`created_by` على كل صف، مرة واحدة للفايل كله، قبل ما
   * أي مسار يكتب. الصفوف بتتكتب زي ما هي، فالتكميل لازم يحصل هنا مش في القارئ.
   */
  data = withRestoreKeys(data, userId);

  const written: Array<{ table: string; rows: number }> = [];
  /** فواتير اتكتبت في مرآة البنود من الملف (٢٨ ديسمبر ٢٠٢٦). */
  let mirrorRowsWritten = 0;
  const missing: string[] = [];
  const absentFromFile: string[] = [];
  const skipped: string[] = [];

  const rowsOf = (table: string): unknown[] | null => {
    const rows = data[table];
    return Array.isArray(rows) ? rows : null;
  };

  /**
   * **الجداول من الملف، مش من قايمة ثابتة** (٢٥ ديسمبر ٢٠٢٦): أي جدول شايله الملف بيتكتب، وأي جدول
   * جديد يتضاف بعدين يسترجع لوحده من غير ما حد يفتكر يضيفه هنا.
   */
  const fileTables = Object.keys(data).filter((k) => !k.startsWith("_") && Array.isArray(data[k]));
  const allTables = [...new Set([...restoreTables(), ...fileTables])];
  const target = new Set(opts.only && opts.only.length > 0 ? opts.only : allTables);
  const previous = opts.only && opts.only.length > 0 ? readRestoreProgress(userId) : null;
  const progress: RestoreProgress = {
    at: now,
    label: opts.label ?? previous?.label ?? "",
    done: previous?.done ?? [],
    remaining: previous?.remaining ?? [...allTables],
    total: allTables.length,
  };
  writeRestoreProgress(userId, progress);
  const settled = (table: string) => {
    progress.done = [...new Set([...progress.done, table])];
    progress.remaining = progress.remaining.filter((name) => name !== table);
    writeRestoreProgress(userId, progress);
    /**
     * **الشاشة تعرف هي فين** (٢٨ ديسمبر ٢٠٢٦، سؤال البوابة: «سبينر بس، مفيش عدّاد»). العدّاد
     * بيتنادى بعد كل جدول — والاسترجاع طويل (٥٤ ألف سطر + ١٠ آلاف مستند)، فسبينر لوحده مش بيقول
     * للمستخدم هو حي ولا واقف.
     */
    try {
      opts.onProgress?.(progress.done.length, progress.total, table);
    } catch {
      /* العدّاد للشاشة، مش جزء من الكتابة */
    }
  };
  /**
   * **فشل الكتابة بيتقال، مش بيتخطى** (٢٧ ديسمبر ٢٠٢٦): `catch { return false }` كان بيخلي الجدول
   * يختفي من التقرير — لا مكتوب ولا ناقص — فالاسترجاع يعلن «مطابق» وهو مش مطابق.
   */
  const failed: Array<{ table: string; rows: number }> = [];
  const writeOne = async (table: string, write: () => Promise<void>) => {
    if (!target.has(table)) return false;
    try {
      await write();
      return true;
    } catch {
      failed.push({ table, rows: (rowsOf(table) ?? []).length });
      return false;
    }
  };

  /**
   * **الغايب ≠ الناقص** (٢٧ ديسمبر ٢٠٢٦): الجدول اللي مش في الملف كان بيتحسب «ناقص» مهما كان، فنسخة
   * سليمة من جهاز مالهوش شيكات ولا عروض أسعار كانت تقول لمينا «الملف مش شايل: الشيكات · العروض …»
   * — نفس اللي حصل في مراجعة الفلوس. الناقص = **الجهاز عليه صفوف والملف مش شايلهم**؛ جدول مالهوش
   * صفوف على الجهاز ومش في الملف مش خسارة، هو صفر على الطرفين.
   */
  const onDeviceRows = async (key: string): Promise<number> => {
    const stored = await readOfflineEntry<unknown>(key, userId).catch(() => undefined);
    return Array.isArray(stored) ? stored.length : stored ? 1 : 0;
  };
  /**
   * **القايمة بتتدمج بالمعرّف، والملف بيكسب** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: استرجاع v5 على جهاز
   * مينا زوّد ٣٨١ سطر بنود وما غيّرش ولا تصحيح). الكتابة فوق القايمة كلها كانت بتضيع صفوف الجهاز اللي
   * الملف مش شايلها، وسكوتها على القيم القديمة في القاعدة كان بيخلي التصحيحات ما توصلش.
   */
  /**
   * **الدمج بلا نسخة زيادة** (٢٨ ديسمبر ٢٠٢٦، بعد ما الاسترجاع قفل البرنامج مرتين على تليفون مينا
   * عند ~٢ دقيقة = OOM). `mergeRowsFileWins` كانت بتبني `Map` بكل المعرّفات (٥٤ ألف سطر + ١٠ آلاف
   * فاتورة) فوق الملف اللي في الرام أصلًا. هنا: `Set` بمعرّفات الملف بس، وقايمة الجهاز بتتفلتر
   * وتتفكّ بعد الكتابة.
   */
  const mergeWithDevice = async (key: string, fileRows: unknown[]): Promise<unknown[]> => {
    const ids = new Set<string>();
    for (const row of fileRows) {
      const id = (row as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id) ids.add(id);
    }
    if (ids.size === 0) return fileRows;
    let device = await readOfflineEntry<unknown>(key, userId).catch(() => undefined);
    const list = Array.isArray(device) ? device : device ? [device] : [];
    device = undefined;
    if (list.length === 0) return fileRows;
    const kept: unknown[] = [];
    for (const row of list) {
      const id = (row as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id && ids.has(id)) continue;
      kept.push(row);
    }
    return kept.length === 0 ? fileRows : [...kept, ...fileRows];
  };
  /** معرّفات صفوف الملف لكل جدول — المقارنة بعد الكتابة بتتم على الصفوف دي بس. */
  const fileIds = new Map<string, Set<string>>();
  const idsInFile = (table: string): Set<string> | null => {
    const known = fileIds.get(table);
    if (known) return known;
    const rows = rowsOf(table);
    if (!rows) return null;
    const ids = new Set<string>();
    for (const row of rows) {
      const id = (row as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id) ids.add(id);
    }
    const out = ids.size > 0 ? ids : null;
    fileIds.set(table, out as Set<string>);
    return out;
  };

  /** المقارنة بعد الكتابة على صفوف الملف بس: صفوف على الجهاز الملف مش شايلها بتفضل بالقصد. */
  const onlyFileRows = (table: string, rows: unknown[]): unknown[] => {
    const ids = idsInFile(table);
    if (!ids || ids.size === 0) return rows;
    return rows.filter((row) => {
      const id = (row as { id?: unknown } | null)?.id;
      return typeof id === "string" && id ? ids.has(id) : true;
    });
  };

  /**
   * **الاسترجاع بيرمي نفس الصفوف اللي التصدير بيرميها** (٣١ ديسمبر ٢٠٢٦، قرار الوالد): ملف خرج من
   * البرنامج ما ينفعش يشيل صف حركة مرفوض من البرنامج نفسه، وملف لسه شايله إما قديم أو مكتوب بمسار
   * اتقرر إنه غلط. رجوعهم بيكسر اشتقاق حركات الفواتير اللي اتفتح في ٢٩ ديسمبر.
   *
   * **الغامض ما بيترميش**: صف له صنف ومفيهوش نوع ممكن يكون من بناء قديم بأعمدة متسمّاة غير كده —
   * بيفضل، وبيتعدّ لوحده عشان القرار يتاخد برقم حقيقي.
   */
  let movementsDropped = 0;
  let movementsAmbiguous = 0;
  for (const [table, key] of Object.entries(DEVICE_COPIES)) {
    const rows = rowsOf(table);
    if (!rows) {
      absentFromFile.push(table);
      if (target.has(table)) settled(table);
      continue;
    }
    if (!target.has(table)) continue;
    /**
     * **المرآة بتاخد الرقم المخزّن، مش المعروض** (٢٤ ديسمبر ٢٠٢٦): ملف النسخة بيقول الرقم اللي على
     * الشاشة (`qty` = ١٨)، والشاشات بتحسبه تاني من المستندات (`applySavedStockAfterCounts`). لو
     * الاسترجاع كتب ١٨ في المرآة، الفاتورة (−٢) تتحسب فوقه والشاشة تقول ١٦. فبنكتب `qty_stored`
     * (الرقم المخزّن الأصلي = ٢٠) في المرآة، والملف يفضل بيوري ١٨ للناس.
     * ملف قديم مفيهوش `qty_stored` بياخد `qty` زي الأول.
     */
    const writeRows =
      table === "stock_movements"
        ? (rows as Array<Record<string, unknown>>).filter((row) => {
            // نفس المسند اللي التصدير بيستخدمه (`isRealMovementRow`) — مسند واحد في الاتجاهين.
            if (isRealMovementRow(row)) return true;
            if (String(row["product_id"] ?? "")) {
              movementsAmbiguous += 1;
              return true;
            }
            movementsDropped += 1;
            return false;
          })
        : table === "products"
        ? (rows as Array<Record<string, unknown>>).map((row) => {
            /**
             * **رقم واحد للكمية، والرقم اللي المستخدم شايفه** (٢٥ ديسمبر ٢٥٢٦، بيانات الجهاز: صنف
             * `qty: 0` · `qty_shown: 57` · `qty_mismatch: true` بعد الاسترجاع — رقمين متناقضين على
             * نفس الشاشة). الترتيب: الرقم المخزّن، وبعده المعروض، وبعده `qty` — والصف بيدخل بلا
             * `qty_shown`/`qty_mismatch` عشان الشاشة ما تعرضش رقمين.
             */
            const stored = row["qty_stored"];
            const shown = row["qty_shown"];
            const raw = row["qty"];
            const pick =
              typeof stored === "number" && Number.isFinite(stored) && stored !== 0
                ? stored
                : typeof shown === "number" && Number.isFinite(shown) && shown !== 0
                  ? shown
                  : typeof stored === "number" && Number.isFinite(stored)
                    ? stored
                    : typeof raw === "number" && Number.isFinite(raw)
                      ? raw
                      : 0;
            const { qty_stored: _s, qty_shown: _sh, qty_mismatch: _m, ...rest } = row;
            return { ...rest, qty: pick };
          })
        : rows;
    /**
     * **صف الملف بيكسب بالمعرّف، والباقي من الجهاز بيفضل** (٢٨ ديسمبر ٢٠٢٦). و`allowShrink` لأن
     * الاستبدال بينقص بالقصد (بنود مكررة بتتشال) — وبيتسجّل `allowed-shrink` في سجل المرايا.
     */
    const merged = await mergeWithDevice(key, writeRows);
    const ok = await writeOne(table, () =>
      writeOfflineEntry(userId, key, { data: merged, savedAt: now }, { allowShrink: true }),
    );
    if (!ok) continue;
    written.push({ table, rows: merged.length });
    settled(table);
    /**
     * **النسخة اللي بالنطاق بتتشال** (٢٨ ديسمبر ٢٠٢٦، مقاس: سند S-16693 على الجهاز ٤٬٠٢١٫٦٣
     * والملف ٢٬٩٣٧٫٢٧ مع إن القايمة اتكتبت بالملف). القوايم بتتخزن بنسختين: `payments` و
     * `payments:<النطاق>`، والقراءة بتفضّل اللي بالنطاق — فالنسخة القديمة كانت بتغلب الملف.
     * بعد كتابة الجدول، النسخة القديمة بتتشال، والقراءة تقع على اللي اتكتب من الملف.
     */
    for (const suffix of [cacheScope(userId), activeCompanyId() ?? "none"]) {
      if (!suffix) continue;
      await removeOfflineEntry(userId, `${key}:${suffix}`).catch(() => false);
    }
  }

  // بنود الفواتير: الشاشات والتقارير بتقراها من مفتاحها المستقل.
  let documentsDropped = 0;
  const items = rowsOf("invoice_items");
  if (!items) {
    absentFromFile.push("invoice_items");
    if (target.has("invoice_items")) settled("invoice_items");
  } else if (target.has("invoice_items")) {
    /**
     * **بنود فاتورة الملف بتتستبدل، مش بتتجمّع** (٢٨ ديسمبر ٢٠٢٦). وفوق ده: **بلا نسخة زيادة**.
     *
     * `invoiceItemsFromDocuments` كانت بتقرا **كل** صفوف المستندات (`invoice:<id>`) من كل النطاقات
     * قبل الدمج — عشرات الآلاف من الصفوف فوق الملف اللي في الرام، وده اللي قفل البرنامج (OOM).
     * مش محتاجين محتوى المستندات: بنشيل صفوفها بالمعرّف بعدين من غير ما نقرا قيمها.
     */
    /**
     * **الملف مش شايل بنود الفاتورة ≠ الملف بيقول إنها فاضية** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة).
     *
     * في v5: ١٠٬٤٥٦ فاتورة ليها بنود و**٣٧٥ لأ**. لو اعتبرنا الـ٣٧٥ «بنودها فاضية»، بنودها اللي على
     * الجهاز تتشال وتفتح فاضية على الشاشة. القاعدة: **الاستبدال بس للفواتير اللي الملف شايل بنودها**
     * فعلاً — الباقي الملف ساكت عنه، واللي على الجهاز بيفضل.
     */
    const fileInvoiceIds = new Set<string>();
    const fileLineIds = new Set<string>();
    for (const row of items as Array<Record<string, unknown>>) {
      const inv = String(row["invoice_id"] ?? "");
      if (inv) fileInvoiceIds.add(inv);
      const id = String(row["id"] ?? "");
      if (id) fileLineIds.add(id);
    }
    let deviceItems = await readOfflineEntry<unknown[]>("invoice_items", userId).catch(() => undefined);
    const kept: unknown[] = [];
    if (Array.isArray(deviceItems)) {
      for (const row of deviceItems) {
        const inv = String((row as { invoice_id?: unknown } | null)?.invoice_id ?? "");
        const id = String((row as { id?: unknown } | null)?.id ?? "");
        if (inv && fileInvoiceIds.has(inv)) continue;
        if (id && fileLineIds.has(id)) continue;
        kept.push(row);
      }
    }
    deviceItems = undefined;
    const mergedRows = kept.length === 0 ? (items as unknown[]) : [...kept, ...(items as unknown[])];
    const ok = await writeOne("invoice_items", () =>
      writeOfflineEntry(userId, "invoice_items", { data: mergedRows, savedAt: now }, { allowShrink: true }),
    );
    if (ok) {
      written.push({ table: "invoice_items", rows: mergedRows.length });
      settled("invoice_items");
      /**
       * **صفوف المستندات القديمة تتشال هنا، قبل أي حاجة تانية** (٢٨ ديسمبر ٢٠٢٦، مقاس على باكاب
       * مينا بعد قفلة ١.٩.٤١٣): القايمة اتكتبت صح بالملف (٥٤٬٢٨٧ سطر، صفر تكرار)، لكن صفوف
       * المستندات (`invoice:<id>`) كانت لسه القديمة — والشاشة والتصدير بيقروا الرأس من الصف قبل
       * القايمة، فخمس قيم فضلت قديمة: 79eaa24b ٦٬٢٤٠ بدل ٥٬٧٦٩ · 1efdec3a مدفوع ٠ بدل ٦٬٨٨٧ ·
       * 8608b18d ٠ بدل ١٬٨٦٠٫٠٢ · c933b2c4 ٠ بدل ١٬٦٨٣ · سند 481bc38d ٤٬٠٢١٫٦٣ بدل ٢٬٩٣٧٫٢٧.
       * مسحهم بدري = أي قراءة في النص ترجع للقايمة الصح، والقفلة في نص كتابة المستندات ما بتسيبش
       * قيمة قديمة على الشاشة.
       */
      if (fileInvoiceIds.size > 0) {
        documentsDropped = await removeInvoiceDocumentsFor(userId, fileInvoiceIds).catch(() => 0);
      }
    }
  }

  /**
   * **الملف القديم مفيهوش حركات مخزون → بنشتقها من بنود الفواتير** (٢٤ ديسمبر ٢٠٢٦).
   *
   * ملف ١١ ديسمبر مفيهوش جدول `stock_movements`، فالاستعادة كانت بتسيب شاشة الحركة فاضية
   * («مفيش حركات») والمخزون يفضل بالرقم المخزّن وحده — يعني البيع مش باين في الحركة. الاشتقاق
   * بيستخدم نفس دالة التصدير، والرقم بيتقال في نتيجة الاستعادة.
   */
  let movementsDerived = 0;
  const fileMovements = rowsOf("stock_movements");
  if ((!fileMovements || fileMovements.length === 0) && target.has("stock_movements")) {
    const invs = (rowsOf("invoices") ?? []) as Array<Record<string, unknown>>;
    const lines = (items ?? []) as Array<Record<string, unknown> & { invoice_id?: string | null; product_id?: string | null }>;
    const derived = deriveInvoiceMovements(invs, lines);
    if (derived.length) {
      const ok = await writeOne("stock_movements", () =>
        writeOfflineEntry(userId, "stock_movements", { data: derived, savedAt: now }),
      );
      if (ok) {
        movementsDerived = derived.length;
        written.push({ table: "stock_movements", rows: derived.length });
        const at = missing.indexOf("stock_movements");
        if (at >= 0) missing.splice(at, 1);
      }
    }
  }

  // الإعدادات: صف واحد في التطبيق، والملف بيشيلها كقايمة.
  const settings = rowsOf("app_settings");
  if (!settings || settings.length === 0) {
    // الإعدادات مش في الملف: النسخة ناقصة، بس مفيش حاجة ضاعت من الملف.
    absentFromFile.push("app_settings");
    if (target.has("app_settings")) settled("app_settings");
  } else if (target.has("app_settings")) {
    const ok = await writeOne("app_settings", () => writeOfflineEntry(userId, "settings", { data: settings[0], savedAt: now }));
    if (ok) {
      written.push({ table: "app_settings", rows: 1 });
      settled("app_settings");
    }
  }

  // الفروع: مكانها في scope.ts مش في مرايا القوايم، والكتابة بتحافظ على فروع الشركات التانية.
  const branches = rowsOf("branches");
  if (target.has("branches") && branches) {
    try {
      const key = `scope-branches-v1:${userId}`;
      const existing = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown[]>;
      const byCompany: Record<string, unknown[]> = { ...existing };
      for (const row of branches) {
        const cid = String((row as { company_id?: unknown }).company_id ?? "");
        if (!cid) continue;
        /**
         * **الاسترجاع بيتكرر بنفس الفروع** (٢٢ ديسمبر ٢٠٢٦): كان بيضيف الصفوف على اللي موجود، فكل
         * استرجاع تاني بيكرّر الفروع. بنضيف اللي مش موجود بس (بالمعرّف).
         */
        const seen = new Set(((byCompany[cid] ?? []) as Array<{ id?: string }>).map((b) => b?.id).filter(Boolean) as string[]);
        const rowId = (row as { id?: string }).id;
        if (rowId && seen.has(rowId)) continue;
        byCompany[cid] = [...(byCompany[cid] ?? []), row];
      }
      localStorage.setItem(key, JSON.stringify(byCompany));
      written.push({ table: "branches", rows: branches.length });
      settled("branches");
    } catch {
      missing.push("branches");
    }
  } else if (target.has("branches")) {
    settled("branches");
  }
  // ملف قديم بلا فروع مش «ناقص»: الفروع مرآة جهاز مش قايمة، والاسترجاع بيشتغل من غيرها.
  /**
   * **اسم المحل ورقم التليفون** (٢٧ ديسمبر ٢٠٢٦): مكانهم `localStorage` تحت `first-open-v1:<user>`
   * (`src/lib/first-open.ts`)، وما كانوش في النسخة ولا في الاسترجاع — فاللي يعمل إزالة وتثبيت يرجع
   * له البرنامج يسأله على اسمه ورقمه، وهما اللي بيطلعوا على كل فاتورة وسند.
   */
  const firstOpen = rowsOf("first_open");
  /**
   * **الإبلاغ مش مربوط بالجدولة** (٢٧ ديسمبر ٢٠٢٦): الحساب كان جوّه `if (target.has("first_open"))`،
   * والجدول مش في الملف مش في `restoreTables()` — فما كانش في `allTables` أصلًا، والشرط ما بينفذش،
   * و«اسم على الجهاز والملف مش شايله» ما كانش بيتقال. الخسارة بتتحسب دايمًا؛ الكتابة بس هي اللي
   * مربوطة بالجدولة (عشان الاستكمال).
   */
  {
    const key = `first-open-v1:${userId}`;
    let onDevice = false;
    try {
      onDevice = !!localStorage.getItem(key);
    } catch {
      onDevice = false;
    }
    const inFile = !!firstOpen && firstOpen.length > 0;
    if (!inFile) {
      // الجهاز عليه اسم ورقم والملف مش شايلهم: خسارة حقيقية، مش «مالهوش صفوف».
      if (onDevice) missing.push("first_open");
    } else if (target.has("first_open")) {
      const row = firstOpen[0] as Record<string, unknown>;
      try {
        localStorage.setItem(
          key,
          JSON.stringify({
            name: String(row["name"] ?? "").trim(),
            phone: String(row["phone"] ?? "").trim(),
            at: String(row["at"] ?? new Date(now).toISOString()),
            // «بعدين» قرار اتاخد — بيمشي مع النسخة، وإلا الشاشة ترجع في نص الشغل.
            ...(row["skipped"] === true ? { skipped: true } : {}),
          }),
        );
        written.push({ table: "first_open", rows: 1 });
      } catch {
        failed.push({ table: "first_open", rows: 1 });
      }
      settled("first_open");
    }
  }


  /**
   * **كل جدول في الملف ليه مكان على الجهاز** (٢٥ ديسمبر ٢٠٢٦): اللي مالوش مرآة معروفة بيتكتب بمفتاحه،
   * مش بيتشال في صمت.
   */
  const handled = new Set<string>([...Object.keys(DEVICE_COPIES), "invoice_items", "app_settings", "branches", "first_open"]);
  for (const table of fileTables) {
    if (handled.has(table)) continue;
    if (!target.has(table)) continue;
    const rows = rowsOf(table);
    if (!rows || rows.length === 0) {
      settled(table);
      continue;
    }
    const ok = await writeOne(table, () => writeOfflineEntry(userId, table, { data: rows, savedAt: now }));
    if (ok) {
      written.push({ table, rows: rows.length });
      settled(table);
    } else {
      skipped.push(table);
    }
  }

  const known = new Set<string>([...Object.keys(DEVICE_COPIES), "invoice_items", "app_settings", "branches", "first_open"]);
  const writtenTablesSet = new Set(written.map((w) => w.table));
  for (const table of Object.keys(data)) {
    if (table.startsWith("_")) continue;
    if (known.has(table)) continue;
    if (writtenTablesSet.has(table)) continue;
    skipped.push(table);
  }

  // التقرير: بنقرا اللي اتكتب تاني من المخزن (مش من الملف) ونقارن الأعداد والمجاميع. لو فيه فرق،
  // الاسترجاع مش مطابق — والحكم ده هو اللي بيظهر على الشاشة قبل ما حد يبني على النسخة دي.
  /**
   * **التحقق جدول جدول** (٢٦ ديسمبر ٢٠٢٦): كان بيقرا كل الجداول المترجعة وبيحطها في `back` — يعني
   * نسخة تالتة كاملة من ٥٤ ألف بند و١١ ألف فاتورة في الرام بعد ما الكتابة خلصت. دلوقتي بنقرا جدول،
   * بنحسب أرقامه، وبنرميه — الأرقام هي اللي بتفضل، مش الصفوف.
   */
  const deviceNumbers: BackupNumbers = { rows: {}, money: {}, totalRows: 0 };
  for (const row of written) {
    // الفروع اتكتبت في scope.ts: مالهاش مرآة في مخزن القوايم، فاللي اتكتب هو اللي في الملف.
    let rowsBack: unknown[];
    if (row.table === "branches") {
      rowsBack = branches ?? [];
    } else if (row.table === "first_open") {
      // من `localStorage` مش من مخزن القوايم: اللي اتكتب هو اللي في الملف.
      rowsBack = firstOpen ?? [];
    } else {
      const key = row.table === "app_settings" ? "settings" : (DEVICE_COPIES[row.table] ?? row.table);
      const stored = await readOfflineEntry<unknown>(key, userId);
      rowsBack = onlyFileRows(row.table, Array.isArray(stored) ? stored : stored ? [stored] : []);
    }
    const one = backupNumbers({ [row.table]: rowsBack });
    Object.assign(deviceNumbers.rows, one.rows);
    Object.assign(deviceNumbers.money, one.money);
    deviceNumbers.totalRows += one.totalRows;
    rowsBack = [];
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
  const diffs = numbersDiff(fileNumbers, deviceNumbers);
  if (progress.remaining.length === 0) clearRestoreProgress(userId);
  /**
   * **الاسترجاع مش «تحميل صفحة أولى»** (٢٥ ديسمبر ٢٠٢٦): بعد ما يكتب، علامة «القايمة كاملة» اللي
   * كانت بتتكتب بعدد صفوف الاسترجاع بتتقفل على العدد ده، فأي مستند جديد ما يظهرش. الاسترجاع جهاز
   * جديد كامل — العلامة تتشال خالص، والقايمة تتحسب من اللي على الجهاز + الطابور.
   */
  /**
   * **صف مستند لكل فاتورة في الملف — والصفوف القديمة بتتشال** (٢٨ ديسمبر ٢٠٢٦).
   *
   * الشاشة بتفتح الفاتورة من `invoice:<id>` الأول، و`useDeviceInvoiceLines` بتقرا البنود من الصفوف
   * دي **قبل** قايمة `invoice_items`. الكود القديم كان بيكتب الصفوف لأحدث ٥٠٠ فاتورة بس، والباقي
   * بيفضل بصفوفه القديمة — يعني قيم وبنود من قبل الاسترجاع. القاعدة: كل فاتورة في الملف بياخد صف
   * مستند من الملف (رأس + بنود)، وصفّه القديم بيتشال من أي نطاق. فاتورة على الجهاز الملف مش شايلها
   * بتفضل بصفها زي ما هو.
   */
  let documentsWritten = 0;
  try {
    /**
     * **المستندات دفعات على الطاير** (٢٨ ديسمبر ٢٠٢٦): `buildInvoiceDocuments` كانت بتبني مصفوفة
     * فيها ١٠٬٨٣١ كائن مستند (كل واحد شايل بنوده) قبل أول كتابة — ده اللي قفل البرنامج. دلوقتي:
     * خريطة بنود لكل فاتورة، والدفعة (٢٠٠) بتتبني وتتكتب وتتفكّ، ومفيش مصفوفة كبيرة.
     */
    const invs = (rowsOf("invoices") ?? []) as Array<Record<string, unknown>>;
    const lines = (rowsOf("invoice_items") ?? []) as Array<Record<string, unknown>>;
    const byInvoice = new Map<string, Array<Record<string, unknown>>>();
    for (const line of lines) {
      const inv = String(line["invoice_id"] ?? "");
      if (!inv) continue;
      const list = byInvoice.get(inv);
      if (list) list.push(line);
      else byInvoice.set(inv, [line]);
    }
    /**
     * **صف مستند بس للفواتير اللي الملف شايل بنودها** (٢٨ ديسمبر ٢٠٢٦): صف مستند بـ
     * `invoice_items: []` لفاتورة الملف ساكت عنها بيمسح بنودها من الشاشة، لأن `useDeviceInvoiceLines`
     * بتقرا صفوف المستندات قبل القايمة. الفاتورة اللي الملف مش شايل بنودها بتسيب صفها القديم زي ما هو.
     */
    const docIds = new Set<string>();
    for (const inv of invs) {
      const id = String(inv["id"] ?? "");
      if (id && byInvoice.has(id)) docIds.add(id);
    }
    if (docIds.size > 0) {
      /**
       * **دفعات أكبر** (٢٨ ديسمبر ٢٠٢٦): ١٠٬٨٣٢ مستند على دفعات ٢٠٠ = ٥٤ معاملة، وكل واحدة بتكتب
       * تقدّم وتخرج للواجهة. ٦٠٠ = ١٩ معاملة بنفس الأمان (كل دفعة معاملة واحدة، والقارئ ما بيشوفش
       * نص مستند). الوقت المتوقع على تليفون: ٣ أضعاف أسرع في الجزء ده.
       */
      const CHUNK = 600;
      let entries: Record<string, { data: unknown; savedAt: number }> = {};
      let inChunk = 0;
      for (const inv of invs) {
        const id = String(inv["id"] ?? "");
        if (!id || !byInvoice.has(id)) continue;
        entries[`invoice:${id}`] = { data: { ...inv, invoice_items: byInvoice.get(id) ?? [] }, savedAt: now };
        inChunk += 1;
        if (inChunk >= CHUNK) {
          const wrote = await writeOfflineEntriesBulk(userId, entries, { allowShrink: true }).catch(() => [] as string[]);
          documentsWritten += wrote.length;
          entries = {};
          inChunk = 0;
          /**
           * **المستندات بتقول إنها بتمشي** (٢٨ ديسمبر ٢٠٢٦، البوابة: «الشاشة ما بتتغيرش ٧٨ ثانية»).
           * الجداول بتخلص بسرعة ويفضل ١٠ آلاف مستند بينكتبوا في السكوت — فالعدّاد ده هو الحركة اللي
           * المستخدم (والقياس) بيشوفها.
           */
          progress.label = `المستندات ${documentsWritten} من ${docIds.size}`;
          writeRestoreProgress(userId, progress);
          try {
            opts.onProgress?.(progress.done.length, progress.total, progress.label);
          } catch {
            /* العدّاد للشاشة */
          }
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      if (inChunk > 0) {
        const wrote = await writeOfflineEntriesBulk(userId, entries, { allowShrink: true }).catch(() => [] as string[]);
        documentsWritten += wrote.length;
      }
    }
    /**
     * **مرآة البنود بتتكتب من الملف نفسه** (٢٨ ديسمبر ٢٠٢٦، مينا: فاتورة محفوظة على الجهاز بتفتح
     * أونلاين وبتقول «محتاجة نت» أوفلاين).
     *
     * الميرور هو اللي بيخلّي فاتورة قديمة، من غير مفتاح `invoice:<id>`، تفتح أوفلاين: `deviceInvoice`
     * بيقرا صفها من `rows` (`data.ts:3583` ← `invoiceFromLinesMirror`). وفي الوضع المحلي الميرور
     * عمره ما بيتكتب — `warmLinesMirror` بينزل من السيرفر (`warmup.ts:194` بترجع فورًا محليًا)،
     * و`linesScopeKey` بترجّع `null` لأن الختم مش موجود. فالاسترجاع كان بيسيب الجهاز بلا ميرور، وأي
     * فاتورة مالها مفتاح تقول «مش متحمّلة».
     *
     * البنود في الملف أصلًا، فالميرور بيتكتب من الاسترجاع: كتابة واحدة، صفر شبكة، ونفس الشكل اللي
     * `readLinesMirror` بتفحصه (`scope` + `schema` + بطاقة `LINES_META_KEY`).
     */
    try {
      if (isLocalOnly() && !storedDataEpoch(userId)) stampCopyEpoch(userId, LOCAL_DATA_EPOCH);
      const mirrorRows = invs
        .filter((inv) => byInvoice.has(String(inv["id"] ?? "")))
        .map((inv) => ({ ...inv, invoice_items: byInvoice.get(String(inv["id"] ?? "")) ?? [] }) as unknown as Invoice);
      // `writeLinesMirror` بترفض الكتابة لو النطاق مش معرّف — بنسيبها تقرر بدل ما نكتب نطاق غلط.
      if (mirrorRows.length > 0 && linesScopeKey(userId) !== null) {
        await writeLinesMirror(userId, mirrorRows, null);
        mirrorRowsWritten = mirrorRows.length;
      }
    } catch {
      /* الميرور مش سبب يفشّل الاسترجاع: البنود مكتوبة في جدولها، والقارئ بيرجع له */
    }
    byInvoice.clear();
  } catch {
    /* المستندات مش أولوية الاسترجاع: الجداول اتكتبت، والقايمة بتقرا منها */
  }

  /**
   * **تنضيف جداول المخزون قبل ما تتكتب** (٢٥ ديسمبر ٢٠٢٦، بيانات الجهاز: `product_stock` صفين
   * متطابقين لنفس المنتج ونفس المستودع، وحركة مخزون stub من غير `product_id`/`qty`/`kind`).
   *
   * التكرار هو أصل مضاعفة الرقم (١١٤ = ٥٧×٢): أي جمع على `product_stock` بيعدّ الصف مرتين. والحركة
   * الـstub مش حركة — بتتحسب صفر وتلخبط أي مجموع. **صف واحد لكل (منتج، مستودع)، والـstub يتشال.**
   */
  try {
    const stock = rowsOf("product_stock") as Array<Record<string, unknown>> | null;
    if (stock && stock.length) {
      const seen = new Set<string>();
      const deduped = stock.filter((row) => {
        const key = `${String(row["product_id"] ?? "")}|${String(row["warehouse_id"] ?? "")}`;
        if (!row["product_id"]) return false;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      await writeOfflineEntry(userId, "product_stock", { data: deduped, savedAt: now }).catch(() => undefined);
    }
    const moves = rowsOf("stock_movements") as Array<Record<string, unknown>> | null;
    if (moves && moves.length) {
      const real = moves.filter((row) => row["product_id"] && typeof row["qty"] === "number" && row["kind"]);
      if (real.length !== moves.length) {
        await writeOfflineEntry(userId, "stock_movements", { data: real, savedAt: now }).catch(() => undefined);
      }
    }
  } catch {
    /* جداول المخزون مش أولوية الاسترجاع */
  }

  /**
   * **القوايم المشتقة القديمة بتتشال** (٢٨ ديسمبر ٢٠٢٦).
   *
   * `readAll("invoices")` بيقرا `invoices_full:<النطاق>` **قبل** `invoices` (`data.ts:1174`)،
   * و`invoices_recent`/`invoices_page`/`party_invoices`/`invoices_lines_since` كاشات بتتكتب في لحظات
   * تانية. لو واحدة فيهم قديمة، الشاشة بتعرض القيم القديمة حتى لو `invoices` اتكتب صح — وده اللي
   * كان بيخلي تصحيحات الملف ما تبانش. الملف هو الحقيقة: الكاشات دي تتشال وتتبني من جديد.
   */
  /**
   * **الكاشات المشتقة بالبادئة** (٢٨ ديسمبر ٢٠٢٦، مقاس: كشف محمود عليان ١٢٣٬٣٧٨٫٠٠ بدل ١٢٤٬٤٦٢٫٣٦ —
   * الفرق ١٬٠٨٤٫٣٦ = سند S-16693 بقيمته القديمة ٤٬٠٢١٫٦٣ بدل ٢٬٩٣٧٫٢٧). السند نفسه في المخزن صح،
   * لكن `party_payments:<id>` لكل طرف كاش قديم والشاشة بتقراه قبل القايمة. مسح الأسماء المجردة ما
   * بيلمسش المفاتيح اللي بالنطاق/بالمعرّف — فبنمسح بالبادئة.
   */
  await removeOfflineEntriesByPrefix(userId, [
    "party_payments",
    "party_invoices",
    "party_balances",
    "party_aging",
    "invoices:",
    "invoices_full",
    "invoices_recent",
    "invoices_page",
    "invoices_lines_since",
    "lines:",
    "doc_counts",
    "home_summary",
  ]).catch(() => 0);

  const derived = [
    "invoices_full",
    "invoices_recent",
    "invoices_page",
    "party_invoices",
    "invoices_lines_since",
    "lines",
    "party_balances",
    "party_aging",
    "home_summary",
    "doc_counts",
  ];
  const scope = cacheScope(userId);
  for (const name of derived) {
    for (const key of [name, `${name}:${scope}`, `${name}:${activeCompanyId() ?? "none"}`]) {
      await removeOfflineEntry(userId, key).catch(() => false);
    }
  }
  /**
   * **قاعدة الجهاز القديمة ما تفضلش شغالة** (٢٨ ديسمبر ٢٠٢٦): القاعدة بتتبني من نسخة وقت فتح
   * البرنامج، وكتابة القايمة عليها بتضيف الناقص بس — فصف موجود بقيم قديمة بيفضل قديم، والأرصدة
   * بتتحسب منه. بعد استرجاع كامل القاعدة دي مش الواقع: بتتقفل، والقراءة ترجع للكاش المسترجع،
   * والبناء الجاي بيحصل من الملف المسترجع.
   */
  try {
    const { dropLocalDbSessionForRestore } = await import("./local-db-session");
    dropLocalDbSessionForRestore(userId);
    const { clearLocalDbReady } = await import("./local-db-flags");
    await clearLocalDbReady(userId);
  } catch {
    /* القاعدة تحسين للسرعة: لو الفصل فشل، الكاش هو المصدر والقراءة بترجع له */
  }

  invalidateListMarks(userId);
  /**
   * **العدّاد بيبدأ من أقصى رقم في الملف** (٢٥ ديسمبر ٢٠٢٦): مرتجع جديد خد `00005` وهو نفس رقم مرتجع
   * مسترجع، لأن العدّاد على الجهاز كان صفر والاسترجاع بيكتب المستندات بس. الأرقام من الفواتير
   * والسندات المسترجعة بترفع الأرضية، فالرقم الجاي = الأقصى + ١.
   */
  try {
    const numbers = [
      ...((rowsOf("invoices") ?? []) as Array<Record<string, unknown>>).map((r) => r["number"] as string | null),
      ...((rowsOf("payments") ?? []) as Array<Record<string, unknown>>).map((r) => r["number"] as string | null),
    ];
    raiseNumberFloor(userId, numbers);
  } catch {
    /* الأرقام مش أولوية الاسترجاع: لو الحساب فشل، المستندات اتكتبت زي ما هي */
  }

  /**
   * **الشغل المعلّق اللي في الملف بيرجع للطابور** (٢٥ ديسمبر ٢٠٢٦، قرار المراجع: «اقراه في
   * الاسترجاع، متشيلهوش»).
   *
   * النسخة الاحتياطية بتكتب `_pending` (فواتير وسندات لسه ما اترفعتش) للقراءة بس، والاسترجاع كان
   * بيتخطاه — يعني مستندات اتعملت أوفلاين تفضل في الملف وتضيع من البرنامج. الشغل المعلّق جزء من
   * بيانات المستخدم: بيتحط في الطابور زي ما هو، وما بيمسحش أي صف موجود.
   */
  try {
    const box = (data as { _pending?: { invoices?: unknown[]; writes?: unknown[] } })._pending;
    const pendingInvoices = Array.isArray(box?.invoices) ? box!.invoices : [];
    const pendingWrites = Array.isArray(box?.writes) ? box!.writes : [];
    if (pendingInvoices.length || pendingWrites.length) {
      const { readQueue, writeQueueRows } = await import("./offline-queue");
      if (pendingInvoices.length) {
        const have = new Set(readQueue(userId).map((q) => q.localId));
        const add = (pendingInvoices as Array<{ localId?: string }>).filter((q) => q?.localId && !have.has(q.localId));
        if (add.length) writeQueueRows(userId, [...readQueue(userId), ...(add as never[])]);
      }
      if (pendingWrites.length) {
        const { readWrites, writeQueuedRows } = await import("./write-queue");
        const have = new Set(readWrites(userId).map((w) => w.qid));
        const add = (pendingWrites as Array<{ qid?: string }>).filter((w) => w?.qid && !have.has(w.qid));
        if (add.length) writeQueuedRows(userId, [...readWrites(userId), ...(add as never[])]);
      }
    }
  } catch {
    /* الشغل المعلّق مش أولوية: المستندات المسترجعة اتكتبت خلاص */
  }

  /**
   * **القراءة الراجعة لكل جدول في الملف** (٢٧ ديسمبر ٢٧): التقرير كان بيعدّ اللي الكود *افتكره*
   * اتكتب. هنا بنعدّ اللي **موجود في المخزن** بعد الكتابة، جدول جدول، والفرق بيتقال بالاسم والعدد.
   *
   * `product_stock` و`stock_movements` ليهم تنضيف مقصود فوق (صف مكرر لنفس الصنف والمخزن، وحركة
   * بلا صنف أو كمية) — الفرق بتاعهم بيتحسب في `cleaned` مش في `notLanded`، عشان ما يبقاش «عيب»
   * ولا يختفي في السكوت.
   */
  const CLEANED = new Set(["product_stock", "stock_movements"]);
  const notLanded: Array<{ table: string; rows: number }> = [];
  const cleaned: Record<string, number> = {};
  const branchesWritten = written.some((w) => w.table === "branches");
  for (const table of fileTables) {
    const fileRows = (rowsOf(table) ?? []).length;
    if (fileRows === 0) continue;
    // اللي فشلت كتابته متسجل في `failed` خلاص — ما يتكررش في القايمة التانية.
    if (failed.some((f) => f.table === table)) continue;
    let back: number;
    if (table === "branches") {
      // الفروع مكانها في `scope.ts` مش في مخزن القوايم: اللي اتكتب هو اللي في الملف.
      back = branchesWritten ? fileRows : 0;
    } else if (table === "first_open") {
      // نفس الحكاية: `localStorage` مش مخزن القوايم.
      back = written.some((w) => w.table === "first_open") ? fileRows : 0;
    } else {
      const key = table === "app_settings" ? "settings" : (DEVICE_COPIES[table] ?? table);
      const stored = await readOfflineEntry<unknown>(key, userId).catch(() => undefined);
      const backRows = onlyFileRows(table, Array.isArray(stored) ? stored : stored ? [stored] : []);
      back = backRows.length;
    }
    const short = fileRows - back;
    if (short <= 0) continue;
    if (CLEANED.has(table)) cleaned[table] = short;
    else notLanded.push({ table, rows: short });
  }
  /**
   * **«ناقص» يعني ضاع، مش يعني «مش في الملف»** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): الملف اللي شايل صفوف
   * وجزء منها ما نزلش على الجهاز = خسارة، ودي وحدها اللي بتمنع «كامل». الجدول اللي الملف مش شايله
   * أصلًا بيتقال في `absentFromFile` وبس — الملف ناقص، بس مفيش حاجة من الملف ضاعت.
   */
  for (const gap of notLanded) if (!missing.includes(gap.table)) missing.push(gap.table);
  const landedOk = missing.length === 0 && failed.length === 0;
  /**
   * **سجل نتيجة بيفضل بعد الخلاص** (٢٨ ديسمبر ٢٠٢٦): التوست بيمشي، و`restore-progress-v1` بيتشال لما
   * يخلص — فالبوابة ما كانتش تقدر تأكد إن الاسترجاع كمّل. السجل ده بيقول إيه اللي نزل وكام، ويفضل.
   */
  try {
    const result = {
      at: now,
      ms: Date.now() - now,
      verified: landedOk && diffs.length === 0,
      complete: landedOk,
      totalRows: written.reduce((sum, w) => sum + w.rows, 0),
      tables: written.length,
      documents: documentsWritten,
      notLanded,
      failed,
      missing,
      absentFromFile,
      diffs,
    };
    writeRestoreResult(userId, result);
    clearRestoreStarted(userId);
    if (typeof console !== "undefined") console.info(`restore:done ${restoreResultText(result)}`);
  } catch {
    /* السجل مساعد */
  }
  /**
   * **أوقات الجرد بترجع مع الاستعادة — على مسار الجهاز كمان** (٢٩ ديسمبر ٢٩، باتش المراجع نزل على
   * `restoreBackup` بس): الشاشة محليًا بتنادي `restoreToDevice` مش `restoreBackup`، فالوقت كان
   * هيفضل فاضي بالظبط على المسار اللي بيستخدمه المندوب. بيتكتب هنا بعد ما الجداول نزلت، والاستبدال
   * مش الدمج (شوف `rememberRestoredCountTimes`).
   */
  try {
    rememberRestoredCountTimes(data, userId);
  } catch {
    /* التخزين رفض: الرصيد المخزّن هو اللي يظهر */
  }
  return {
    written,
    missing,
    absentFromFile,
    skipped,
    totalRows: written.reduce((sum, w) => sum + w.rows, 0),
    complete: landedOk,
    fileNumbers,
    deviceNumbers,
    diffs,
    verified: landedOk && diffs.length === 0,
    movementsDerived,
    ...(movementsDropped > 0 ? { movementsDropped } : {}),
    ...(movementsAmbiguous > 0 ? { movementsAmbiguous } : {}),
    notLanded,
    failed,
    cleaned,
    documentsWritten,
    documentsDropped,
    mirrorInvoices: mirrorRowsWritten,
  };
}
