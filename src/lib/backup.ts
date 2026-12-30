import { voucherCompanyId } from "./scope";
import { cairoDay } from "./cairo-time";
import { supabase } from "@/integrations/supabase/client";
import { remapIds, rowsWithoutId } from "./backup-remap";
import { listLegacyBackups, loadLegacyBackup } from "@/lib/backup.functions";
import { withoutSecrets } from "@/lib/backup-secrets";
import { t } from "@/lib/i18n";
import { NETWORK_WORDS, isOnline } from "@/lib/offline-errors";
import { currentUserId as sessionUserId } from "@/lib/session";
import { invoiceItemsFromDocuments, lastUserId, readInvoiceDocsFor, readLinesMirror, readOfflineEntry, readOfflineEntryAnyName, writeOfflineEntryAnyName, writeOfflineEntryOnly } from "@/lib/offline-cache";
import { settingsEntryName } from "@/lib/offline-names";
import { parseQueue, readQueue } from "@/lib/offline-queue";
import { readWrites, type QueuedWrite } from "@/lib/write-queue";
import { queuedCountMovements, queuedTransferMovements } from "@/lib/local-ledger";
import { activeCompanyId } from "@/lib/scope";
import { isLocalOnly } from "@/lib/local-only";
import { assignVoucherNumbers, mergeVoucherNumbers, readVoucherNumbers, voucherNumberOf } from "@/lib/voucher-numbers";
import { displayInvoiceNumber } from "@/lib/invoice-numbers";
import { applySavedStockAfterCounts } from "@/lib/stock-onhand";
import { countTimesOf, rememberRestoredCountTimes } from "@/lib/stock-count-times";
import { deriveInvoiceMovements, isRealMovementRow, movementRowFromQueue, needsDerivedMovements } from "@/lib/stock-movements-derive";
import { beforeCutover, stockCutoverAt } from "@/lib/stock-cutover";
import { APPLY_STOCK_ON_SAVE } from "@/lib/local-products";
import { storedUserId } from "@/lib/auth-session";
/**
 * **مين المستندات اللي حركتها بقت جوّه `products.qty`؟** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الشاشة بتتخطى المستندات اللي بعد السقف (`pending.ts:2090`) لأن الحفظ حرّك الرقم المخزّن. الملف
 * كان بيبعت الطابور بس، فحركة المستندات المحفوظة بتتحسب مرتين — ورقم الملف يخالف رقم الشاشة.
 * الدالة دي هي القاعدة نفسها، مكتوبة مرة واحدة عشان تتختبر لوحدها.
 */
export function exportStockSkipIds(input: {
  applyStockOnSave: boolean;
  cutover: number | null;
  saved: Array<{ id?: string | null; created_at?: string | null }>;
  queuedIds: string[];
}): Set<string> {
  const out = new Set<string>(input.queuedIds);
  if (!input.applyStockOnSave || input.cutover === null) return out;
  for (const doc of input.saved) {
    if (beforeCutover(doc?.created_at, input.cutover)) continue;
    if (doc?.id) out.add(String(doc.id));
  }
  return out;
}


/**
 * Backup and restore run in the app itself, on the Supabase client it already has, so the same code
 * works in the browser and inside the Android app (which has no hosted server to call).
 *
 * A backup is a gzipped JSON file of the user's data. It leaves the app through the phone's own
 * share sheet, and an automatic copy is kept in the app's storage on the device, so nothing here
 * writes to the cloud any more: the bucket only holds copies made before this change, and those
 * stay readable and restorable.
 */
const BUCKET = "backups";
const TABLES = ["products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses"] as const;

/**
 * Everything else a rep would hate to lose. Read one table at a time: a table that is missing on an
 * older account is skipped and named in `_meta.skipped`, instead of breaking the whole backup.
 */
const EXTRA_TABLES = [
  "quotations",
  "customer_visits",
  "cheques",
  "price_lists",
  "price_list_prices",
  "product_categories",
  "rep_advances",
  "promotions",
  "warehouses",
  "product_stock",
  "stock_transfers",
  // سجل المخزون: الحركة اللي بتشرح كل كمية. البرنامج رايح يبقى محلي بالكامل، ومن غير السجل ده
  // تاريخ المخزون بيضيع في أول استرجاع (كان ناقص من التصدير — مراجعة ١٦ ديسمبر ٢٠٢٦).
  "stock_movements",
  // إشعارات الشركة على الجهاز (تنبيهات المخزون والسعر).
  "notifications",
  // Everything else he would hate to lose: orders taken through the public link, the shortage list,
  // the team targets, who did what, memberships, and his own activation requests.
  "orders",
  "wanted_items",
  "member_targets",
  "activity_log",
  // `memberships` اتشال: الجدول ده مش موجود على القاعدة أصلاً (الميجريشنز بتعمل `company_members`)،
  // فكان بيتخطى في صمت في كل نسخة. `company_members` نفسه في `REFERENCE_TABLES` — بيتقرا للعلم
  // ومابيترجعش أبدًا (ملف بيمشي على واتساب ما ينفعش يمنح أدوار)، فمالوش طريق استرجاع عن قصد.
  "activation_requests",
  // Branches and each company's store settings: a backup that lost them would bring the invoices back
  // with no branch to belong to. «companies» itself stays a reference table (see below), never restored.
  "branches",
  "company_settings",
  // صلاحيات الأدوار والتخصيص لكل مستخدم (سلسلة شاشة الصلاحيات، ١٩ ديسمبر ٢٠٢٦): إعداد الشركة نفسه،
  // زي `company_settings`. من غيرهم الاسترجاع بيرجّع الفواتير بإعدادات صلاحيات قديمة أو فاضية،
  // ومينا يعيد ترتيب الصلاحيات بإيده بعد كل استرجاع. الاسترجاع بيعمله صاحب الشركة على شركته،
  // فالملف ما بيمنحش حد صلاحية برّه.
  "role_permissions",
  "user_permissions",
  // **الإشعارات الخاصة بكل مستخدم** (٢٥ ديسمبر ٢٠٢٦): `notifications` هي إشعارات الشركة،
  // و`notification_private` اللي بيتبعت لصاحب الحساب لوحده. كانت بره النسخة، فالاسترجاع بيرجّع
  // الشركة من غير اللي اتبعت له شخصيًا.
  "notification_private",
  // **مين مشرف على مين** (٢٥ ديسمبر ٢٠٢٦): صفوف ربط المشرف بالمناديب. من غيرها الاسترجاع بيرجّع
  // الحسابات بلا هيكل إشراف، والمشرف يفتح يلاقي مفيش حد تحته.
  "supervisor_reps",
] as const;

/**
 * Read into the file for reference only, never applied on restore: the team and its join codes.
 * A backup file travels through WhatsApp; a file that grants roles, or that carries the codes that
 * let anyone join the company, is a way in, not a safety net. The codes can be regenerated from the
 * app; the members are managed by the join flow.
 */
const REFERENCE_TABLES = ["companies", "company_members"] as const;

/**
 * **بيانات أول فتح: اسم المحل ورقم التليفون** (٢٧ ديسمبر ٢٠٢٦).
 *
 * مكانهم `localStorage` تحت `first-open-v1:<userId>` (`src/lib/first-open.ts`)، وما كانوش في النسخة
 * ولا في الاسترجاع خالص: اللي يعمل إزالة وتثبيت يرجع له البرنامج يسأله على اسمه ورقمه تاني — والاسم
 * والرقم هما اللي بيطلعوا على كل فاتورة وسند وكشف. مش جدول على القاعدة، فمالهمش قايمة في
 * `BACKUP_TABLES`؛ بيتقرا ويكتب بمفتاحه زي الفروع.
 */
const LOCAL_KEY_TABLES = ["first_open", "mirror_log"] as const;

/**
 * كل الجداول اللي بتتصدّر. مصدّرة عشان حارس واحد يضمن إن أي جدول جديد في البرنامج بيتحفظ أو بيتكتب
 * في قايمة الاستثناءات بسبب — النسخة دي هي الأمان الوحيد بعد ما يبقى البرنامج محلي.
 */
export const BACKUP_TABLES: readonly string[] = [...TABLES, ...EXTRA_TABLES];

/**
 * كل جدول بيدخل الملف بأي طريقة: القوايم فوق، والمراجع (شركة/عضوية)، و`app_settings` اللي بتتصدّر
 * بفرعها الخاص (سطر ٢٢٦) من غير أي أسرار. الحارس بيسأل: أي جدول البرنامج بيستخدمه لازم يكون هنا أو
 * في استثناء مكتوب السبب.
 */
export const BACKUP_COVERAGE: readonly string[] = [...TABLES, ...EXTRA_TABLES, ...REFERENCE_TABLES, "app_settings"];

/**
 * Copies kept on the device.
 *
 * **عشرة، زي ما مينا وافق** (٦ ديسمبر ٢٠٢٦، ٠٢:٥١): «آخر ١٠ نسخ يومية، والأقدم بيتمسح». الرقم ده كان
 * اتنزّل لـ٢ من غير قرار، ومعناه إن خطأ في نسختين يودّي آخر عشرة أيام. عشر ملفات مضغوطة مش حمل
 * على تليفون.
 */
export const KEEP_LOCAL = 10;

export type BackupWhere = "phone" | "account";

export interface BackupCopy {
  /** Local: the snapshot id. Cloud: the storage object name (or a `drive:` id from the old copies). */
  id: string;
  name: string;
  createdTime: string;
  size: number;
  where: BackupWhere;
}

/**
 * A table the account does not have (an older database) is a skip worth naming. A read that failed
 * for any other reason - a page that timed out, a connection that dropped, a refusal - means the
 * file is not the backup he thinks he has.
 */
/**
 * The device keeps a copy of the lists the app shows (see offline-cache.ts). With no connection those
 * copies are the only rows there are, and a rep working in the street would otherwise get no backup at
 * all. A table read from the device is named in `_meta.device`, and one the device does not have is
 * named in `_meta.missing`, so the file never claims to be more than it is.
 */
/** جدول في الملف → مفتاح مراياه على الجهاز. */
export const DEVICE_COPIES: Record<string, string> = {
  products: "products",
  // الأقسام ليها مرايا على الجهاز بنفس الاسم (categoriesQuery)، ومن غيرها الأصناف بترجع بلا أقسام.
  product_categories: "product_categories",
  customers: "customers",
  suppliers: "suppliers",
  invoices: "invoices",
  payments: "payments",
  expenses: "expenses",
  quotations: "quotations",
  customer_visits: "visits",
  cheques: "cheques",
  price_lists: "price_lists",
  price_list_prices: "price_list_prices",
  rep_advances: "advances",
  promotions: "promotions",
  warehouses: "warehouses",
  product_stock: "product_stock",
  stock_transfers: "stock_transfers",
  stock_movements: "stock_movements",
  notifications: "notifications",
  orders: "orders",
  // `wanted_items` كانت هنا ومفتاحها `wanted`، **ومرايتها عمرها ما بتتكتب** (`wantedQuery`
  // محدش بيناديها ولا ليها خطوة في الـwarmup). النتيجة: الجدول يفضل في `missing` في كل جهاز،
  // فـ`complete` = false دايمًا، والنسخة التلقائية اليومية ما بتحفظش ملف أبدًا (١٨ ديسمبر ٢٠٢٦).
  // مش مرآة جهاز — جدول سيرفر بس، وبيتقال في `server_only`.
};

/** The branches this phone keeps, for every company it has worked in. */
export async function branchesFromDevice(userId?: string | null): Promise<unknown[] | undefined> {
  try {
    const uid = userId ?? (await lastUserId());
    if (!uid || typeof localStorage === "undefined") return undefined;
    const raw = localStorage.getItem(`scope-branches-v1:${uid}`);
    if (!raw) return undefined;
    const all = JSON.parse(raw) as Record<string, Array<Record<string, unknown>>>;
    const rows = Object.values(all ?? {}).flatMap((list) => (Array.isArray(list) ? list : []));
    return rows.length ? rows : undefined;
  } catch {
    return undefined;
  }
}

/** What the device itself can supply for a table, or undefined when it has nothing. */

/**
 * **الطابور فوق الجداول** (٢٣ ديسمبر ٢٠٢٦، ٣٠٢).
 *
 * البرنامج محلي بالكامل: مفيش سيرفر يفضّي الطابور، فالكتابة بتفضل في `owrites-v1` / `oqueue-v2` والجداول
 * المحفوظة بتفضل فاضية. النسخة كانت بتقرا الجداول بس، فطلعت ١ سجل (`branches`) وفاضية من الأصناف
 * والعملاء والفواتير — نسخة تطمّن ومش بتأمّن. هنا الطابور بيتقرا ويتراكم فوق الجداول (بإزالة التكرار
 * بالـ`id`)، من غير أي كتابة ومن غير أي لمس لمسار الحفظ.
 */
function queueRowsFor(table: string, uid: string | undefined): unknown[] {
  if (!uid) return [];
  try {
    if (table === "invoices" || table === "invoice_items") {
      const queue = readQueue(uid);
      const rows: unknown[] = [];
      for (const q of queue) {
        if (!q?.invoice || q.invoiceSent) continue;
        const header = {
          id: q.localId,
          ...q.invoice,
          created_at: q.invoice.created_at ?? new Date(q.createdAt).toISOString(),
        } as Record<string, unknown>;
        if (table === "invoices") rows.push(header);
        else for (const it of q.items ?? []) rows.push({ ...it, invoice_id: q.localId });
      }
      return rows;
    }
    const writes = readWrites(uid);
    if (table === "products") {
      return writes
        .filter((w) => w.op === "product")
        .map((w) => {
          const a = w.args as { id?: string | null; payload?: Record<string, unknown> };
          return { ...(a.payload ?? {}), id: a.id ?? w.clientId, created_at: new Date(w.createdAt).toISOString() };
        });
    }
    if (table === "customers" || table === "suppliers") {
      const kind = table === "customers" ? "customers" : "suppliers";
      return writes
        .filter((w) => w.op === "party" && (w.args as { kind?: string }).kind === kind)
        .map((w) => {
          const a = w.args as { id?: string | null; payload?: Record<string, unknown> };
          return {
            ...(a.payload ?? {}),
            id: a.id ?? w.clientId,
            party_type: table === "customers" ? "customer" : "supplier",
            created_at: new Date(w.createdAt).toISOString(),
          };
        });
    }
    if (table === "payments") {
      return writes
        .filter((w) => w.op === "payment")
        .map((w) => ({ ...((w.args as { payload?: Record<string, unknown> }).payload ?? {}), id: (w.args as { id?: string }).id ?? w.clientId }));
    }
    if (table === "stock_movements") {
      // **حركات المخزون في الطابور** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): بدونها النسخة بتحفظ رصيد الصنف بس،
      // والاسترجاع يرجّع صنف ١٠ و«داخل ٠ · خارج ٠ · مفيش حركات» — أرقام غلط بعد كل استرجاع.
      const written = writes
        .filter((w) => w.op === "stock_movement")
        .map((w) => movementRowFromQueue(w.args as Record<string, unknown>, w.clientId, w.createdAt))
        // صف بلا صنف أو نوع أو كمية ما يتكتبش: هو اللي بيمنع اشتقاق حركات الفواتير بعد كده.
        .filter((r): r is Record<string, unknown> => r !== null);
      /**
       * **التحويل والجرد حركة برضه** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤). الاتنين بيتكتبوا في الطابور كـ`transfer`
       * و`stock_count`، مش كـ`stock_movement`، فكانوا بيغيبوا عن الملف: تحويل اتعمل على الجهاز يرجع
       * بعد الاسترجاع كأنه ما حصلش، والجرد المعتمد يرجع بكمية قديمة. الحساب هنا من نفس دالتين
       * الشاشات (`queuedTransferMovements` / `queuedCountMovements`) — مفيش حساب تاني للحركة.
       */
      /**
       * **الحركة المشتقة بتاخد وقت العملية نفسها، مش وقت التصدير** (٢٥ ديسمبر ٢٠٢٥/٢٠٢٦): القياس
       * على vc295 طلّع حركة `q:count:0` بـ`created_at` = لحظة التصدير — حركة مخزون مالهاش وجود
       * بتاريخها الحقيقي. `writes` فيها `createdAt` لكل عملية، فبناخده منها؛ ولو مش موجود،
       * العملية ما تتكتبش بدل ما تتكتب بوقت غلط.
       */
      const atOf = (clientId: string | undefined): string | null => {
        if (!clientId) return null;
        const w = writes.find((x) => x.clientId === clientId);
        return w ? new Date(w.createdAt).toISOString() : null;
      };
      const transfers = queuedTransferMovements(writes)
        .map((m, i) => ({
          id: `q:transfer:${i}`,
          product_id: m.productId,
          warehouse_id: m.warehouseId ?? null,
          qty: m.qty,
          kind: m.source,
          created_at: m.createdAt ?? atOf(m.clientId),
        }))
        .filter((row) => row.created_at !== null);
      const counts = queuedCountMovements(writes)
        .map((m, i) => ({
          id: `q:count:${i}`,
          product_id: m.productId,
          warehouse_id: m.warehouseId ?? null,
          qty: m.qty,
          kind: m.source,
          created_at: m.createdAt ?? atOf(m.clientId),
        }))
        .filter((row) => row.created_at !== null);
      return [...written, ...transfers, ...counts];
    }
    if (table === "product_stock") {
      /**
       * **أرصدة المخازن في الوضع المحلي** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): صف `product_stock` بيتكتب في الطابور
       * جوه `stock_count` (`args.qty` و`args.warehouseId`)، والجدول المحفوظ بيفضل فاضي. النسخة كانت
       * تطلع من غير أرصدة مخازن، والاسترجاع يرجّع صنف بلا رف. آخر جرد لكل (صنف · مخزن) هو الصح.
       */
      const latest = new Map<string, { product_id: string; warehouse_id: string | null; qty: number }>();
      for (const w of writes) {
        if (w.op !== "stock_count") continue;
        latest.set(`${w.args.id}|${w.args.warehouseId ?? ""}`, {
          product_id: w.args.id,
          warehouse_id: w.args.warehouseId ?? null,
          qty: w.args.qty,
        });
      }
      return [...latest.values()];
    }
    if (table === "stock_transfers") {
      /**
       * **التحويلات بين المخازن في الوضع المحلي** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): الجدول بيتقرا من المرايا
       * المحفوظة، والتحويل اللي اتعمل على الجهاز بيفضل في الطابور (`op: transfer`) — فالنسخة كانت
       * تطلع «كاملة» وفيها صفر تحويلات، والاسترجاع يرجّع مخازن بأرقام مش مطابقة للورق.
       */
      return writes
        .filter((w): w is Extract<QueuedWrite, { op: "transfer" }> => w.op === "transfer")
        .map((w) => ({
          id: `q:transfer:${w.clientId}`,
          product_id: w.args.productId,
          from_warehouse: w.args.from,
          to_warehouse: w.args.to,
          qty: w.args.qty,
          created_at: new Date(w.createdAt).toISOString(),
        }));
    }
    if (table === "expenses") {
      return writes
        .filter((w) => w.op === "expense")
        .map((w) => ({ ...((w.args as { payload?: Record<string, unknown> }).payload ?? {}), id: (w.args as { id?: string }).id ?? w.clientId }));
    }
  } catch {
    // طابور مش مقروء = مفيش صفوف زيادة؛ الجداول المحفوظة هي اللي بتتحفظ.
    return [];
  }
  return [];
}

/** صفوف الجدول + صفوف الطابور، بلا تكرار (الطابور يكسب لأنه الأحدث). */
function mergeRows(table: string, saved: unknown[] | undefined, uid: string | undefined): unknown[] | undefined {
  const queued = queueRowsFor(table, uid);
  if (queued.length === 0) return saved;
  const byId = new Map<string, unknown>();
  const key = (r: unknown, i: number) => {
    const id = (r as { id?: unknown })?.id;
    return typeof id === "string" && id ? id : `#${i}`;
  };
  (saved ?? []).forEach((r, i) => byId.set(key(r, i), r));
  queued.forEach((r, i) => byId.set(key(r, i), r));
  return [...byId.values()];
}

async function savedRowsRaw(key: string, uid: string | undefined): Promise<unknown[] | undefined> {
  const rows = await readOfflineEntry<unknown>(key, uid).catch(() => undefined);
  return Array.isArray(rows) ? rows : rows && typeof rows === "object" ? [rows] : undefined;
}

/** آخر اسم مفتاح نجحت بيه قراءة الإعدادات — بيتسجل في `_meta` عشان القياس. */
let settingsSourceName: string | null = null;

/** الاسم اللي نجحت بيه قراءة الإعدادات في آخر نسخة — للقياس والتقرير، مش سر. */
export function settingsKeyUsed(): string | null {
  return settingsSourceName;
}

async function deviceRows(table: string): Promise<unknown[] | undefined> {
  /**
   * **مفتاح الجهاز لازم** (٢٣ ديسمبر ٢٠٢٦، ٣٠٢): `readOfflineEntry` من غير معرّف المستخدم بتقرا نطاق
   * تاني (فاضي)، فالنسخة كانت بتطلع فيها `branches` بس — ١ سجل — والعملاء والأصناف والفواتير صفر،
   * والشاشة تطمّن المستخدم وهو مش متأمّن. الشاشات بتقرا بمفتاح المستخدم، والنسخة تقرا بنفسه.
   */
  /**
   * **المستخدم الحالي قبل «آخر مستخدم»** (٢٧ ديسمبر ٢٠٢٦، قياس البوابة: `app_settings` بيطلع
   * `store_name: ""` و`user_id: ""` في البناء القديم والجديد). `lastUserId()` ممكن يكون حساب
   * تاني على نفس الجهاز (أو فاضي)، والصفوف محفوظة بمفتاح `storedUserId()` — فالإعدادات كانت
   * بتتقرا من نطاق فاضي واسم المحل يطلع مش مسجّل. الترتيب: المستخدم الحالي، وبعده آخر مستخدم.
   */
  const uid = storedUserId() ?? (await lastUserId()) ?? undefined;
  /**
   * **السندات من نفس مصدر الشاشات** (٢٥ ديسمبر ٢٠٢٦): المراجع صدّر نسخة على جهاز نضيف
   * فيها سند صرف ١٠٠، فطلع في الملف **صفين كل واحد `{"id":"..."}` وبس** — بلا مبلغ ولا طرف ولا تاريخ.
   * السبب: `DEVICE_COPIES.payments` بيقرا ميرور `payments` (فاضي في الوضع المحلي) و`mergeRows` بيزوّد
   * صفوف ناقصة من الطابور. `readAll("payments")` بتبني الصف كامل من `paymentRowFromWrite` — نفس اللي
   * الشاشة بتقراه. النسخة لازم تقرا من نفس المصدر، وإلا كل استرجاع يرجّع سند فاضي.
   */
  if (table === "payments") {
    const local = (await import("./read-all").then((m) => m.readAll("payments")).catch(() => [])) as Array<Record<string, unknown>>;
    if (local.length) {
      /**
       * **رقم السند** (٢٥ ديسمبر ٢٠٢٦): الرقم مش عمود في الصف — الشاشة بتولّده من
       * `assignVoucherNumbers` على كل السندات (`payments.tsx:266`). فالملف كان بيطلع ٣ سندات بلا
       * أرقام (RC-00001 · PV-00001). هنا بنولّده بنفس الدالة بالحرف، مش بنسخة تانية من المنطق.
       */
      try {
        /**
         * **مفتاح الشركة ما يبقاش فاضي** (٢٥ ديسمبر ٢٠٢٦): `activeCompanyId() ?? ""` كان بيكتب عدّاد
         * الأرقام في `voucher-numbers-v1:` بلاحقة فاضية، والشاشة بتقرا `voucher-numbers-v1:<company>`
         * — مخزنين، والرقم بيتولّد مرتين (RC-00002 في الملف مقابل RC-00004 على الشاشة).
         */
        const store = assignVoucherNumbers(voucherCompanyId(), local as never);
        return local.map((row) => ({
          ...row,
          number: (row["number"] as string | null | undefined) ?? voucherNumberOf(store, String(row["id"] ?? "")),
        }));
      } catch {
        return local;
      }
    }
  }
  /**
   * **الفواتير من نفس مصدر الشاشات، وبرقمها المعروض** (٢٥ ديسمبر ٢٠٢٦): الملف كان بيطلع
   * `L-CR-00004` والشاشة `00004`. `readAll("invoices")` بترجّع المحفوظ + الطابور، والرقم بيمر على
   * `displayInvoiceNumber` — نفس الشكل اللي المستخدم شافه، فالاسترجاع يرجّع مستندات بأرقامها.
   */
  if (table === "invoices") {
    const local = (await import("./read-all").then((m) => m.readAll("invoices")).catch(() => [])) as Array<Record<string, unknown>>;
    if (local.length) return local.map((row) => ({ ...row, number: displayInvoiceNumber(row["number"] as string | null) }));
  }
  if (table === "invoice_items") {
    /**
     * **بنود الفواتير: من الميرور الكامل، بلا سقف** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤، مينا: «نسخة بتشيل ٢٠٠٠ بند
     * من ١٠٧٣٤ مش نسخة، دي فخ»). الميرور على الجهاز كان بيحفظ بنود الفواتير اللي اتفتحت بس
     * (`LAZY_AT_START`)، فنسخة الجهاز تطلع بجزء من البنود. الحل: `fillInvoiceItemsMirror` بتملا
     * الميرور بكل البنود من السيرفر (صفحة ورا صفحة) **قبل** بناء الملف، والنسخة نفسها بتفضل
     * بتقرا من الجهاز بس — عقد «النسخة ما بتلمسش السيرفر» زي ما هو.
     */
    /**
     * **البنود من فواتير نفس المصدر** (٢٥ ديسمبر ٢٠٢٦): في الوضع المحلي الفاتورة وبنودها في الطابور،
     * وميرور `invoice_items` فاضي — فالنسخة كانت تطلع ببند واحد من فاتورتين (بند فاتورة الشراء ضايع)،
     * وحركة المخزون بتتشتق من بند واحد. `readAll("invoices")` بترجّع كل فاتورة ببنودها.
     */
    const fromInvoices = (await import("./read-all")
      .then((m) => m.readAll("invoices"))
      .catch(() => [])) as Array<Record<string, unknown>>;
    const flat = fromInvoices.flatMap((inv) =>
      (Array.isArray(inv["invoice_items"]) ? (inv["invoice_items"] as Array<Record<string, unknown>>) : []).map((it) => ({
        ...it,
        invoice_id: (it["invoice_id"] as string | undefined) ?? (inv["id"] as string | undefined),
      })),
    );
    /**
     * **إنقاذ بنود الفاتورة اللي مستندها في نطاق تاني — جوّه مسار التصدير نفسه** (٢٨ ديسمبر ٢٠٢٦،
     * بوابة: ٨ فواتير محلية بصفر بنود والملف بنفس البايتات). الإصلاح الأول كان في
     * `fillInvoiceItemsMirror`، وهي **مش بتتنادى في الوضع المحلي** (`warmup.ts:196` بترجع قبلها) ولا
     * من `buildBackup` خالص — فالملف ما كانش بيتغيّر.
     *
     * القاعدة: أي فاتورة في القايمة ما ساهمتش ببند في `flat`، بنقرا مستندها بمفتاحه من أي نطاق
     * وبناخد بنوده. العدد صغير (الفواتير بلا بنود بس) ⇒ حفنة قراءات.
     */
    const coveredInvoices = new Set(flat.map((row) => String(row["invoice_id"] ?? "")).filter(Boolean));
    const orphans = fromInvoices
      .map((inv) => String(inv["id"] ?? ""))
      .filter((id) => id && !coveredInvoices.has(id))
      .slice(0, 2000);
    /**
     * **قراءة من أي نطاق، مش من النطاق الحالي** (٢٨ ديسمبر ٢٠٢٦): المفاتيح على الجهاز
     * `ocache-v2:u:<user>:<scope>|invoice:<uuid>`، و`readOfflineEntry("invoice:<id>")` بتبني المفتاح
     * من النطاق النشط — ولو اختلف، القراءة فاضية. المسح هنا لكل نطاقات المستخدم مرة واحدة،
     * والمعرّفات المطلوبة بس.
     */
    const docsById = orphans.length > 0 ? await readInvoiceDocsFor(uid ?? "", new Set(orphans)).catch(() => new Map()) : new Map();
    for (const id of orphans) {
      const doc = docsById.get(id) as { invoice_items?: Array<Record<string, unknown>> } | undefined;
      const lines = Array.isArray(doc?.invoice_items) ? doc!.invoice_items! : [];
      for (const line of lines) {
        if (!line || typeof line !== "object") continue;
        flat.push({ ...line, invoice_id: (line["invoice_id"] as string | undefined) ?? id });
      }
    }
    const all = await readOfflineEntry<unknown>("invoice_items", uid);
    const merged = mergeRows("invoice_items", Array.isArray(all) ? all : undefined, uid);
    /**
     * **اتحاد، مش اختيار** (٢٧ ديسمبر ٢٠٢٦): كان بيرجّع واحد من المصدرين — اللي عدده أكبر.
     * والبنود اللي موجودة **جوّه** صف الفاتورة بس (٧٤ فاتورة عند مينا) مش في الميرور، فكانت
     * بتتشال من الملف لما الميرور أكبر. البنود اللي في الفاتورة والبنود اللي في الميرور بيتجمعوا
     * بالمعرّف، وسطر الفاتورة بيكسب عند التصادم.
     */
    const union = new Map<string, Record<string, unknown>>();
    for (const row of merged ?? []) {
      const id = String((row as { id?: unknown }).id ?? "");
      if (id) union.set(id, row as Record<string, unknown>);
    }
    for (const row of flat) {
      const id = String((row as { id?: unknown }).id ?? "");
      if (!id || !union.has(id)) union.set(id || `#flat-${union.size}`, row);
    }
    if (union.size > 0) return [...union.values()];
    const mirror = await readLinesMirror();
    if (!mirror) return undefined;
    // Lines are kept only for the invoices that were opened; the mirror holds them with their invoice.
    const rows = mirror.rows.flatMap((r) =>
      (r.invoice_items ?? []).map((it) => ({ ...it, invoice_id: (it as { invoice_id?: string }).invoice_id ?? r.id })),
    );
    return rows.length ? rows : undefined;
  }
  if (table === "branches") {
    // الفروع مكانها على الجهاز في `scope-branches-v1` (scope.ts) مش في مرايا القوايم: من غير الحالة
    // الخاصة دي النسخة الاحتياطية بتطلع من غير فروع، والاسترجاع بيرجّع فواتير بلا فرع.
    return branchesFromDevice();
  }
  /**
   * **`app_settings` على الجهاز مفتاحها `settings`** (٢٥ ديسمبر ٢٠٢٦): `DEVICE_COPIES` مفيهاش
   * `settings`، فـ`deviceRows("settings")` كانت بترجع `undefined` دايمًا ⇒ `missing: ["app_settings"]`
   * في كل نسخة و`complete: false` واسم الملف «partial» على جهاز محلي فيه إعدادات محفوظة فعلًا.
   */
  if (table === "settings") {
    /**
     * **الاسم الكامل، وبعده القديم** (٢٦ ديسمبر ٢٠٢٦، vc386): الصف اللي على الجهاز اسمه
     * `settings:none` (من مفتاح الشاشة `["settings", company]`)، والقراءة كانت باسم `settings`
     * فترجع فاضي → `missing: ["app_settings"]` → `complete: false` → **النسخة التلقائية ما بتحفظش
     * ملف خالص**. القياس الحيّ: الصف موجود بـ١٦ حقل والإعدادات محفوظة، والنسخة تقول «ناقصة».
     */
    /**
     * **كل الأسماء المحتملة، واحد ورا التاني** (٢٧ ديسمبر ٢٠٢٦، شاشة التحقق: «ناقص خالص: الإعدادات»
     * مع إن الإعدادات محفوظة). الاسم بيتحسب من `activeCompanyId()`، ولو الشركة مش معلومة وقت التصدير
     * الاسم يطلع `settings:none` والصف محفوظ باسم شركة تانية ⇒ النسخة تقول ناقص وهي موجودة.
     * الترتيب: شركة الجلسة، ثم `none`، ثم الاسم المجرّد.
     */
    const names = [settingsEntryName(activeCompanyId()), settingsEntryName(null), "settings"].filter(
      (n, i, all) => !!n && all.indexOf(n) === i,
    );
    for (const name of names) {
      const saved = await readOfflineEntryAnyName<unknown>(name, uid).catch(() => undefined);
      const rows = Array.isArray(saved) ? saved : saved && typeof saved === "object" ? [saved] : undefined;
      if (rows && rows.length) {
        // الاسم اللي نجح بيتسجل مع النسخة: القياس الجاي يقول أي مفتاح هو الصح بدل التخمين.
        settingsSourceName = name;
        return rows;
      }
    }
    return undefined;
  }
  if (table === "mirror_log") {
    /**
     * **سجل مرايا الجهاز بيتصدّر** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد): أول فشل كتابة على جهاز مينا لازم
     * يبان في الملف بالاسم والسبب. السجل مفتاح `localStorage` (`mirror-log-v1`) وما كانش بيطلع في
     * النسخة خالص، فكان الفشل الوحيد اللي عندنا هو `console.warn` اللي محدش شافه.
     *
     * ومش في قوايم «الناقص»: جهاز لسه ما سجّلش ولا حدث مش نسخة ناقصة.
     */
    try {
      const { readMirrorLog } = await import("./mirror-log");
      const rows = readMirrorLog();
      return Array.isArray(rows) ? (rows as unknown[]) : undefined;
    } catch {
      return undefined;
    }
  }
  if (table === "first_open") {
    /**
     * **الاسم والرقم من مخزن الجهاز** (٢٧ ديسمبر ٢٠٢٦): صف واحد، ولو المستخدم دوس «بعدين» بس
     * (مفيش اسم) مفيش حاجة تتحفظ — بنرجّع `undefined` مش صف فاضي.
     */
    try {
      const ids = [(await lastUserId()) ?? undefined, storedUserId() ?? undefined].filter(Boolean) as string[];
      for (const id of ids) {
        const raw = localStorage.getItem(`first-open-v1:${id}`);
        if (!raw) continue;
        const row = JSON.parse(raw) as Record<string, unknown> | null;
        if (!row || typeof row !== "object") continue;
        /**
         * **«بعدين» بترجع كمان** (٢٧ ديسمبر ٢٠٢٦): اللي دوس «بعدين» مكتوب في نفس المفتاح
         * (`{skipped:true}`). لو الملف ما شالهوش، الشاشة ترجع تظهر في نص الشغل بعد كل إزالة وتثبيت —
         * والقرار بتاعه بيتكتب تاني. بنحفظه زي ما هو.
         */
        return [{ ...row }];
      }
    } catch {
      /* مخزن الجهاز مش متاح */
    }
    return undefined;
  }
  const key = DEVICE_COPIES[table];
  if (!key) return undefined;
  /**
   * **الأصناف من نفس مصدر الشاشات** (٢٥ ديسمبر ٢٠٢٦): ميرور `products` فاضي في الوضع المحلي، فـ`base`
   * تطلع `undefined` وبلوك حساب الرصيد كله بيتخطى — والصنف يتكتب `qty: 0` والشاشة تقول ٢.
   * `readAll("products")` بترجّع المحفوظ + الطابور، وبعدها نفس `documentStockMap` بتحسب المعروض.
   */
  let base: unknown[] | undefined;
  if (table === "products") {
    const local = (await import("./read-all").then((m) => m.readAll("products")).catch(() => [])) as unknown[];
    if (local.length) base = local;
  }
  /**
   * **قراءة الجدول من نفس مصدر الشاشات، وبأي معرّف مستخدم** (٢٥ ديسمبر ٢٠٢٦، بيانات الجهاز:
   * ١١ صنفًا في الكاش و`products` مش في الملف، و`stock_movements`/`product_stock` كمان).
   *
   * النسخة كانت بتقرا ميرور واحد بمعرّف `lastUserId()`. الشاشات بتقرا من `readAll` (المحفوظ +
   * الطابور) وبمعرّف الجلسة — فجدول زي `products` يطلع «مش متاح» والصنف يضيع من النسخة، والاسترجاع
   * مايقدرش يرجّعه. القاعدة: **نفس مصدر الشاشة، وبأي معرّف من الاتنين** — أول واحد بيرجّع صفوف.
   */
  if (!base) {
    const viaScreens = (await import("./read-all").then((m) => m.readAll(table as never)).catch(() => [])) as unknown[];
    if (viaScreens.length) base = viaScreens;
  }
  if (!base) {
    const readFor = async (who: string | undefined) => {
      const rows = await readOfflineEntry<unknown>(key, who).catch(() => undefined);
      return Array.isArray(rows) ? rows : rows && typeof rows === "object" ? [rows] : undefined;
    };
    base = await readFor(uid);
    if (!base) {
      const sessionUser = storedUserId() ?? undefined;
      if (sessionUser && sessionUser !== uid) base = await readFor(sessionUser);
    }
  }
  const merged = mergeRows(table, base, uid);
  /**
   * **حساب رصيد الصنف ما يوقّعش الجدول** (٢٥ ديسمبر ٢٠٢٦، P0): على vc296 اختفى `products` كله من
   * الملف (٠ من ١١ صنف، `missing:["products"]`) — لأن حساب الرصيد (`applySavedStockAfterCounts`)
   * رمى، والالتقاط اللي حوالين قراءة الجدول حوّله لـ«الجدول ناقص». **جدول كامل بيضيع عشان رقم.**
   * القاعدة: لو الحساب فشل، الصفوف زي ما هي بتتكتب — رقم مخزّن أفضل من جدول غايب.
   */
  if (table === "products" && merged) {
    /**
     * **رصيد الصنف في الملف = الرصيد اللي على الشاشة** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): `products.qty` المخزّن
     * بيفضل رقم الافتتاحي لأن كتابة الرصيد عند الحفظ مقفولة، والشاشات بتحسب الرصيد من المستندات.
     * النسخة كانت بتاخد الرقم المخزّن (١٠) والجهاز يقول ٣ — فاسترجاعها يرجع رصيد غلط مع فاتورة
     * البيع موجودة. الحساب هنا بنفس دالة الشاشات (`documentStockMap`).
     */
    /**
     * **المستندات من نفس مصدر شاشة المخزون** (٢٥ ديسمبر ٢٠٢٦): الشاشة بتحسب الرقم من
     * `readAll("invoices")` (المحفوظ + الطابور **ببنودهم**) + الجرد المعلّق. النسخة كانت بتاخد
     * الميرور المحفوظ + الطابور بلا بنود، فحساب المخزون بيرجع صفر والصنف يتكتب `qty: 0` والشاشة ٥٧.
     */
    const liveDocs = (await import("./read-all").then((m) => m.readAll("invoices")).catch(() => [])) as Array<Record<string, unknown>>;
    /**
     * **البنود بتتعلّق بالفواتير قبل الحساب** (٢٥ ديسمبر ٢٠٢٦): قايمة الفواتير على الجهاز بتتنزّل
     * برؤوس بس، فحساب المخزون كان بيدّي صفر لكل صنف ⇒ `qty: 0` والشاشة ٥٨. نفس قاعدة الشاشة:
     * سطور المستند لو موجودة، وإلا سطور المخزن.
     */
    if (liveDocs.length) {
      const mirror = (await readOfflineEntry<unknown>("invoice_items", uid).catch(() => undefined)) as
        | Array<Record<string, unknown>>
        | undefined;
      const byInvoice = new Map<string, Array<Record<string, unknown>>>();
      for (const it of Array.isArray(mirror) ? mirror : []) {
        const key = String(it["invoice_id"] ?? "");
        if (!key) continue;
        const bucket = byInvoice.get(key);
        if (bucket) bucket.push(it);
        else byInvoice.set(key, [it]);
      }
      for (const inv of liveDocs) {
        const own = inv["invoice_items"];
        if (Array.isArray(own) && own.length > 0) continue;
        const lines = byInvoice.get(String(inv["id"] ?? ""));
        if (lines) inv["invoice_items"] = lines;
      }
    }
    const saved = (await savedRowsRaw("invoices", uid)) ?? [];
    const queued = (uid ? readQueue(uid) : [])
      .filter((q) => q?.invoice && !q.invoiceSent)
      .map((q) => ({ ...q.invoice, id: q.localId, invoice_items: q.items ?? [] }));
    const docs = (liveDocs.length ? liveDocs : [...saved, ...queued]) as never[];
    /**
     * **نفس دالة الشاشات بالحرف** (٢٤ ديسمبر ٢٠٢٦): الملف لازم يقول الرقم اللي مينا شايفه — بما فيه
     * الجرد. `documentStockMap` بتحسب المخزّن + كل المستندات، وبعد الجرد الشاشة بتحسب من لحظة العدّ
     * بس (`applySavedStockAfterCounts`). فالملف كان بيقول ١٤ والشاشة ١٦.
     *
     * وكمان بيتكتب **الرقم المخزّن الأصلي** في `qty_stored`: من غير كده الاسترجاع بيكتب الرقم المعروض
     * في المرآة، والشاشة تحسب المستندات تاني فوقه — الصنف ٢٠ اللي اتباع منه ٢ يرجّع **١٦** بدل ١٨.
     */
    const countTimes = countTimesOf(uid);
    /**
     * **نفس قاعدة الشاشة** (٢٤ ديسمبر ٢٠٢٦): لما كتابة الكمية شغالة، الحفظ بيحط حركة المستند جوّه
     * `products.qty`، والشاشة بتتخطى المستندات اللي بعد السقف (`pending.ts:2090`). الملف كان بيبعت
     * الطابور بس كـ`skipIds`، فحركة المستندات المحفوظة بتتحسب مرتين في النسخة — رقم على الشاشة
     * ورقم تاني في الملف، والملف هو اللي بيرجع بالاستعادة.
     */
    const cutover = APPLY_STOCK_ON_SAVE ? stockCutoverAt(uid ?? storedUserId()) : null;
    void cutover;
    // **`queuedIds` فاضية**: الطابور داخل في `docs` خلاص، فتمريره تاني بيستثني حركته من الحساب.
    let shown: Array<Record<string, unknown>>;
    try {
      shown = applySavedStockAfterCounts(
        merged as never[],
        docs as never[],
        countTimes,
        // **`Set` مش مصفوفة** (٢٥ ديسمبر ٢٠٢٦): `applySavedStockAfterCounts` بتنادي `skipIds.has`،
        // فتمرير `[]` كان بيرمي استثناء، والالتقاط بيكتب الصفوف المخزّنة زي ما هي — فـ`qty` تطلع
        // صفر والشاشة ٥٧، و`qty_stored`/`qty_mismatch` ما يتكتبوش خالص.
        new Set<string>(),
      ) as unknown as Array<Record<string, unknown>>;
    } catch {
      // الحساب فشل: الصفوف المخزّنة بتتكتب زي ما هي، والجدول ما يغيبش — وبعلامة إن الرقم مش محسوب.
      return (merged as Array<Record<string, unknown>>).map((row) => ({
        ...row,
        qty_stored: Number(row["qty"]) || 0,
        qty_shown: Number(row["qty"]) || 0,
        qty_mismatch: false,
      }));
    }
    const storedQty = new Map((merged as Array<Record<string, unknown>>).map((r) => [String(r["id"] ?? ""), Number(r["qty"]) || 0]));
    /**
     * **`qty` في الملف = الرقم المخزّن زي ما هو** (٢٥ ديسمبر ٢٠٢٦): القياس على vc292 طلّع `qty: 0`
     * لكل الـ١١ صنف والشاشة بتقول ٥٧ — لأن الرقم المحسوب من المستندات بيرجع صفر لما المستندات
     * ناقصة. الرقم المخزّن هو اللي بيتسترجع، فهو اللي بيتكتب؛ والرقم المحسوب بيتحفظ في `qty_shown`
     * للعلم بس. الاسترجاع بيرجّع اللي كان، والشاشة بتحسب زي ما بتحسب دايمًا.
     */
    return shown.map((row) => {
      const id = String(row["id"] ?? "");
      const stored = storedQty.get(id);
      const stored0 = stored === undefined ? Number(row["qty"]) || 0 : stored;
      const shown0 = Number(row["qty"]) || 0;
      /**
       * **`qty` = الرقم اللي على الشاشة** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع): «بطاطس ٥٧ على الشاشة
       * و٠ في الملف». الرقم المخزّن بيتحفظ في `qty_stored` عشان الاسترجاع يرجّع اللي كان، والشاشة
       * تحسب المستندات فوقه زي ما بتعمل دايمًا.
       */
      /**
       * **الفرق بين الرقمين مش عيب يتخبى** (٢٥ ديسمبر ٢٠٢٦): لو المخزّن ≠ المعروض، الملف بيقول
       * `qty_mismatch: true` مع الاتنين. الاسترجاع بيرجّع `qty_stored` (زي ما كان)، والمستخدم بيشوف
       * إن في حاجة مش متزامنة بدل ما الرقمين يتخبوا ورا بعض.
       */
      /**
       * **الرقم المخزّن هو المرجع** (٢٥ ديسمبر ٢٠٢٦، قرار المراجع على بيانات حقيقية: بطاطس مالوش ولا
       * حركة مخزون، فحساب الرصيد من الحركات لازم يطلع صفر — والشاشة كانت بتقول ٠ والملف ١١٤ =
       * ٥٧×٢ من `product_stock` المكرر).
       *
       * الرقم اللي بيتكتب في الملف هو **المخزّن**، ومفيش `qty_shown`/`qty_mismatch` تانيين: رقم واحد
       * للصنف في الملف وفي الاسترجاع وفي الشاشة. الحركات تتحسب منه بعد كده، مش العكس.
       */
      return { ...row, qty: stored0, qty_stored: stored0 };
    });
  }
  /**
   * **الصفوف الفاضية بتتشال، والاشتقاق بيفتح لو مفيش غير جرد** (٢٩ ديسمبر ٢٠٢٦): ٣٥١ صف في جدول
   * الحركات عند مينا معرّف وتاريخ بس، ووجودهم كان بيقفل باب اشتقاق حركات الفواتير في كل نسخة.
   */
  const keptMovements = table === "stock_movements" ? (merged ?? []).filter((r) => isRealMovementRow(r as Record<string, unknown>)) : merged;
  if (table === "stock_movements" && needsDerivedMovements(keptMovements as Array<Record<string, unknown>>)) {
    /**
     * **حركات المخزون من المستندات** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): مفيش جدول حركات مكتوب على الجهاز —
     * الحركة بتتشتق من الفواتير. النسخة كانت تطلع من غير حركات والشاشة تقول «نسخة كاملة»،
     * والاسترجاع يرجّع صنف ١٠ بلا حركة. هنا بنكتب الحركة المشتقة صراحة في الملف.
     */
    /**
     * **حركات المخزون من نفس مصدر الفواتير** (٢٥ ديسمبر ٢٠٢٦): كانت بتتشتق من الميرور المحفوظ بس،
     * وفاتورة الشراء اللي في الطابور ما كانتش تدخل — فحركة الشراء (٣ قطع) ناقصة من الملف وواحد بس
     * موجود. `readAll("invoices")` بترجّع المحفوظ + الطابور ببنودهم.
     */
    const liveInvoices = (await import("./read-all").then((m) => m.readAll("invoices")).catch(() => [])) as Array<Record<string, unknown>>;
    const invoices = (liveInvoices.length
      ? liveInvoices
      : (mergeRows("invoices", await savedRowsRaw("invoices", uid), uid) ?? [])) as Array<Record<string, unknown>>;
    /**
     * **البنود في مفتاحها المستقل** (٢٤ ديسمبر ٢٠٢٦): الفواتير في الميرور مالهاش `invoice_items`
     * جوّاها، فاشتقاق الحركة كان بيرجع فاضي و`stock_movements` تطلع «ناقصة» في كل نسخة، وشاشة
     * الحركة تقول «مفيش حركات» بعد أي استرجاع. بنقرا البنود من مفتاحها لو الفواتير مش شايلاها.
     */
    const embedded = invoices.some((inv) => Array.isArray(inv["invoice_items"]) && (inv["invoice_items"] as unknown[]).length > 0);
    /**
     * **البنود من الطابور كمان** (٢٥ ديسمبر ٢٠٢٦، vc287): على جهاز محلي، الفاتورة بتتحفظ في الطابور
     * وميرور البنود على الجهاز بيبقى فاضي — فاشتقاق الحركة كان بيرجع [] و`stock_movements` تطلع
     * «ناقصة» في الملف، والصنف يتكتب `qty: 0` بدل ٣ اللي على الشاشة. البنود بتتقرا من نفس مصدر
     * الفواتير: المحفوظ + الطابور.
     */
    const lines = embedded
      ? undefined
      : ((mergeRows("invoice_items", await savedRowsRaw("invoice_items", uid).catch(() => undefined), uid) ?? []) as Array<
          Record<string, unknown>
        >);
    const out = deriveInvoiceMovements(invoices, lines as never);
    /**
     * **مفيش صف حركة ناقص في الملف** (٢٥ ديسمبر ٢٠٢٦): القياس على vc292 طلّع صف حركة فيه `id` و
     * `created_at` بس. صف مشتق بلا صنف ولا كمية مش حركة — بيتشال، والحركة الحقيقية بس هي اللي تتكتب.
     */
    const real = out.filter((m) => {
      const row = m as Record<string, unknown>;
      const product = String(row["product_id"] ?? "");
      return product !== "" && row["qty"] !== undefined && row["qty"] !== null;
    });
    if (real.length) return [...(keptMovements ?? []), ...real];
  }
  /**
   * **جدول الحركات اللي كل صفوفه مش حركات = موجود وفاضي، مش ناقص** (٣٠ ديسمبر ٢٠٢٦): عند مينا
   * ٣٥١ صف بمعرّف وتاريخ بس. الفلتر بيرميهم، والدالة كانت ترجّع `undefined` — فالجدول يتعلّم
   * «ناقص» في كل نسخة، والنسخة تفضل `complete: false`، والنسخة التلقائية اليومية **ما تتحفظش
   * أبدًا**. الصفوف المش حقيقية بتتشال من الملف، والجدول نفسه بيتكتب فاضي زي أي جدول اتقرا وطلع صفر.
   */
  if (table === "stock_movements") {
    if (keptMovements && keptMovements.length) return keptMovements;
    return merged && merged.length ? [] : undefined;
  }
  return merged && merged.length ? merged : undefined;
}

function missingTable(message: string): boolean {
  // **عمود مش موجود ≠ جدول مش موجود**: `product_stock` و`member_targets` و`company_settings` مالهاش
  // عمود `id`، و`.order("id")` بترمي 42703 — وكانت بتتقرا كـ«الجدول مش على الحساب» فتتخطى بصمت
  // والملف يقول `complete: true` وهو ناقص ٣ جداول (١٨ ديسمبر ٢٠٢٦).
  if (/column .* does not exist/i.test(message)) return false;
  return /does not exist|undefined_table|schema cache|could not find the table|relation .* does not exist|42P01/i.test(message);
}

/** One page of a table. A table with no `id` column is read unordered instead of being skipped. */
async function readTablePage(t: string, from: number): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const page = () => supabase.from(t as never).select("*").range(from, from + 999);
  const first = await withPageDeadline(supabase.from(t as never).select("*").order("id").range(from, from + 999));
  if (first.error && /column .* does not exist/i.test(first.error.message)) return withPageDeadline(page());
  return first;
}

/**
 * **الصفحة اللي تفشل بتتطلب تاني على نفس المكان** (٢٢ ديسمبر ٢٠٢٦): النسخة كانت بتسيب الجدول كله
 * أول ما صفحة واحدة تفشل، فترجع لمرآة الجهاز — وهي ناقصة أصلًا — أو تعلن الجدول ناقص. مينا بعت
 * نسخة ناقصة وهو مش شايف. صفحة وقعت على شبكة موبايل مش معناها إن الجدول مش موجود؛ بتتطلب تاني
 * بنفس `from` وبفاصل بيكبر، وبعد كده بس الجدول بيتحسب ناقص.
 */
const PAGE_TRIES = 3;
const PAGE_RETRY_MS = 300;

async function readTablePageRetrying(
  t: string,
  from: number,
  tries = PAGE_TRIES,
): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  let last = await readTablePage(t, from);
  for (let attempt = 1; attempt < tries && last.error; attempt++) {
    // جدول مش على الحساب مش هيتغير بالاستنى: بيتسجّل من أول مرة.
    if (missingTable(last.error.message)) return last;
    await new Promise((r) => setTimeout(r, PAGE_RETRY_MS * attempt));
    last = await readTablePage(t, from);
  }
  return last;
}

/** The backup stopped because a table could not be read in full: nothing was written. */
export class BackupIncompleteError extends Error {
  constructor(readonly table: string, detail: string) {
    super(`backup stopped at ${table}: ${detail}`);
    this.name = "BackupIncompleteError";
  }
}

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (error || !id) throw new Error("Not signed in");
  return id;
}

/** Reads everything the app owns into one object. No upload, no network beyond the reads. */
/** How far the copy has got: the table being read and how many rows are in hand. */
export interface BackupProgress {
  table: string;
  rows: number;
  tablesDone: number;
  tablesTotal: number;
}

/**
 * How long one page of a backup may take before it is given up on.
 *
 * The copy reads the database table by table, and a request that never answers used to leave the
 * button spinning with no message and no end: his 10,667 invoices and 3,896 vouchers are dozens of
 * pages, and one stalled page was enough. A page that misses this deadline is treated like a failed
 * page — the device copy answers for that table, or the file says the table is missing.
 */
const BACKUP_PAGE_TIMEOUT_MS = 20_000;

const NO_ID_TABLES = new Set(["product_stock", "company_settings", "member_targets", "app_settings"]);

function stableRowId(seed: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const code = seed.charCodeAt(i);
    a = (a ^ code) >>> 0;
    a = Math.imul(a, 0x01000193) >>> 0;
    b = (b + Math.imul(code + i, 0x9e3779b1)) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, "0");
  const body = `${hex(a)}${hex(b)}${hex((a ^ b) >>> 0)}${hex((a + b) >>> 0)}`;
  return `${body.slice(0, 8)}-${body.slice(8, 12)}-4${body.slice(13, 16)}-8${body.slice(17, 20)}-${body.slice(20, 32)}`;
}

export function withStableIds(backup: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...backup };
  for (const [table, value] of Object.entries(out)) {
    if (table.startsWith("_") || !Array.isArray(value) || NO_ID_TABLES.has(table)) continue;
    out[table] = value.map((row) => {
      if (!row || typeof row !== "object") return row;
      const record = row as Record<string, unknown>;
      if (typeof record["id"] === "string" && record["id"]) return record;
      return { ...record, id: stableRowId(`${table}:${JSON.stringify(record)}`) };
    });
  }
  return out;
}

export async function buildBackup(onProgress?: (p: BackupProgress) => void): Promise<Record<string, unknown>> {
  const backup: Record<string, unknown> = {};
  const skipped: string[] = [];
  const device: string[] = [];
  const missing: string[] = [];
  /** جداول رجعت من الجهاز أو اعلنت ناقصة — بندور عليها تاني في الآخر. */
  const fellBack = new Set<string>();
  /**
   * **جهاز من غير نت ما يستناش ٦ مرات على كل جدول** (٢٢ ديسمبر ٢٠٢٦): جدول فشل تمامًا معناه إن
   * الوصلة واقعة، فاللي بعده بيتقرا مرة واحدة من غير ما نستنى — والمرور الأخير بيتشال خالص. من غير
   * كده نسخة أوفلاين كانت بتقعد دقيقة كاملة بتستنى شبكة مش موجودة.
   */
  let offline = false;
  /** جداول اتقرأت من السيرفر فعلًا: لو ولا واحد، يبقى النت مش موجود والمرور الأخير ملوش لازمة. */
  let serverTables = 0;
  const total = TABLES.length + EXTRA_TABLES.length;
  let done = 0;
  for (const t of [...TABLES, ...EXTRA_TABLES]) {
    const rows: unknown[] = [];
    onProgress?.({ table: t, rows: 0, tablesDone: done, tablesTotal: total });
    let read = 0;
    try {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await readTablePageRetrying(t, from, offline ? 1 : PAGE_TRIES);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
        read = rows.length;
        onProgress?.({ table: t, rows: rows.length, tablesDone: done, tablesTotal: total });
        if ((data ?? []).length < 1000) break;
      }
      backup[t] = rows;
      offline = false;
      serverTables += 1;
    } catch (e) {
      const message = (e as Error)?.message ?? "";
      // A table this account does not have (an older database) must not cost him the whole backup.
      if (missingTable(message)) {
        skipped.push(t);
      } else {
        offline = true;
        // No connection, or a read that did not finish: the device copy is the backup he can still
        // take in the street. When the device has nothing either, the table is named as missing and
        // the file says so - never a quiet, short backup that looks complete.
        const fromDevice = await deviceRows(t).catch(() => undefined);
        if (fromDevice) {
          backup[t] = fromDevice;
          device.push(t);
          fellBack.add(t);
        } else {
          missing.push(t);
          fellBack.add(t);
        }
      }
    }
    // **العدّاد بيتحرك على كل مسار.** `done` كان بيزيد في مسار النجاح بس، والجداول اللي بترجع من
    // الجهاز أو بتتخطى كانت بتعدّي من غير زيادة: نسخة أوفلاين من ٤٠ جدول كانت تقف عند **٣٩** —
    // والعدّاد اللي ما يوصلش الآخر بيقول للمستخدم إن النسخة ما خلصتش وهي خلصت (١٨ ديسمبر ٢٠٢٦).
    done += 1;
    onProgress?.({ table: t, rows: read, tablesDone: done, tablesTotal: total });
  }
  /**
   * **وبعد ما كل حاجة اتقرأت، بنسأل السيرفر تاني عن الجداول اللي رجعت من الجهاز** (٢٢ ديسمبر ٢٠٢٦).
   * وصلة قطعت لصفحة واحدة بترجع عادة قبل ما النسخة تخلص، وجدول مقروء من السيرفر هو الجدول كله مش
   * المرآة الناقصة. اللي ينجح هنا بيتشال من `device`، واللي يفشل بيفضل على نسخة الجهاز والملف
   * بيقول كده بالاسم.
   */
  for (const t of serverTables === 0 ? [] : fellBack) {
    try {
      const rows: unknown[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await readTablePageRetrying(t, from);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
        onProgress?.({ table: t, rows: rows.length, tablesDone: done, tablesTotal: total });
        if ((data ?? []).length < 1000) break;
      }
      backup[t] = rows;
      const at = device.indexOf(t);
      if (at >= 0) device.splice(at, 1);
      const gone = missing.indexOf(t);
      if (gone >= 0) missing.splice(gone, 1);
    } catch {
      // بيفضل زي ما هو: نسخة الجهاز أو ناقص بالاسم — والحالتين مكتوبين في `_meta`.
    }
  }

  // Every column, so a setting added later is not silently left out of his only backup. The PIN
  // hash is stripped: it is a way into the app, not data.
  const { data: settings, error: sErr } = await supabase.from("app_settings").select("*").maybeSingle();
  /**
   * **الإعدادات بتتصدّر من الجهاز لو السيرفر ما رجّعهاش** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: نسخة
   * كاملة ٢٦٤ سجل رجعت من غير تذييل ولا اسم شركة ولا مقاس ورق — لأن `app_settings` ما كانش في الملف
   * أصلًا، و`_meta.missing = ["app_settings"]`).
   *
   * الكود كان بيسأل السيرفر، وبيقع على الجهاز **بس لو السيرفر رجّع خطأ**. في الوضع المحلي السيرفر
   * بيرد بلا صفوف وبلا خطأ، فالإعدادات كانت بتضيع في صمت — والملف يقول «ناقص» بدل ما ياخدها من
   * الجهاز. القاعدة: **لو السيرفر ما جابش صف، الجهاز هو المصدر** — والصف الفاضي بيتكتب فاضي.
   */
  const fromServer = !sErr && settings ? [settings as Record<string, unknown>] : undefined;
  /**
   * **الجهاز بيكمّل الفراغ في صف السيرفر** (٢٧ ديسمبر ٢٠٢٦، قياس البوابة: `app_settings` في الملف
   * طلع `store_name: ""` و`user_id: ""` ⇒ «اسم المحل غير مسجّل» في كل نسخة احتياطية). السيرفر في
   * الوضع المحلي بيرد بصف فاضي (مش خطأ)، فالكود كان بياخده وخلاص وما بيقراش إعدادات الجهاز.
   * القاعدة: السيرفر الأول، وأي خانة فاضية بتتاخد من الجهاز — مفيش قيمة موجودة بتتغيّر.
   */
  const deviceSettings = await deviceRows("settings").catch(() => undefined);
  const deviceRow = (deviceSettings && deviceSettings.length ? (deviceSettings[0] as Record<string, unknown>) : undefined) ?? undefined;
  const merged: Record<string, unknown> | undefined = fromServer && deviceRow ? { ...deviceRow, ...fromServer } : undefined;
  if (merged && deviceRow) {
    for (const [key, value] of Object.entries(deviceRow)) {
      const current = merged[key];
      if (current === undefined || current === null || current === "") merged[key] = value;
    }
  }
  const fromDevice = fromServer ? undefined : deviceSettings;
  const settingsRows = (merged ? [merged] : fromServer) ?? (fromDevice && fromDevice.length ? (fromDevice as Record<string, unknown>[]) : undefined);
  if (settingsRows) {
    backup["app_settings"] = settingsRows.map((r) => withoutSecrets(r as Record<string, unknown>));
    if (!fromServer) device.push("app_settings");
  } else {
    missing.push("app_settings");
  }

  for (const t of REFERENCE_TABLES) {
    try {
      const { data, error } = await supabase.from(t as never).select("*").limit(1000);
      if (error) throw new Error(error.message);
      backup[t] = (data ?? []).map((r) => withoutSecrets(r as Record<string, unknown>));
    } catch {
      const saved = await deviceRows(t).catch(() => undefined);
      if (saved) {
        backup[t] = saved;
        device.push(t);
      } else {
        missing.push(t);
      }
    }
  }

  // Where the invoice lines in this file came from, and how old they are. A backup read off the
  // phone's own mirror is complete, but it is only as fresh as the last download: anyone looking at
  // the file has to be able to tell which of the two it holds.
  const linesMirror = await readLinesMirror().catch(() => undefined);
  const linesFromDevice = device.includes("invoice_items");
  /**
   * **النسخة بتقول تغطية البنود، مش عددها بس** (٢٤ ديسمبر ٢٠٢٦): ملف فيه ٢٠٠٠ بند لـ١٠٧٣٤ فاتورة
   * كان بيقول «تمت» — ومينا فاكر إنه أمانه الوحيد. التغطية بتتحسب هنا وتتحفظ في `_meta`، والاسترجاع
   * والشاشة بيقروا منها.
   */
  const invoiceRowsForLines = Array.isArray(backup["invoices"]) ? (backup["invoices"] as Array<{ id?: string }>) : [];
  const lineRowsForCoverage = Array.isArray(backup["invoice_items"]) ? (backup["invoice_items"] as Array<{ invoice_id?: string }>) : [];
  const invoiceIds = new Set(invoiceRowsForLines.map((r) => r?.id).filter(Boolean) as string[]);
  const coveredIds = new Set(lineRowsForCoverage.map((l) => l?.invoice_id).filter(Boolean) as string[]);
  const covered = [...invoiceIds].filter((id) => coveredIds.has(id)).length;
  const coverage = invoiceIds.size ? covered / invoiceIds.size : 1;
  const lines = {
    source: linesFromDevice ? "device" : backup["invoice_items"] ? "server" : "none",
    at: linesFromDevice ? (linesMirror?.savedAt ? new Date(linesMirror.savedAt).toISOString() : null) : new Date().toISOString(),
    rows: lineRowsForCoverage.length,
    invoices: invoiceIds.size,
    covered,
    // ٠ = مفيش ولا فاتورة ليها بنود، ١ = كلهم.
    coverage: Math.round(coverage * 1000) / 1000,
  };
  /**
   * **الجداول اللي ملف من غيرها مش نسخة.** قايمة `missing` بتتكوّن من الجداول اللي ليها مرآة على
   * الجهاز ومالهاش صف — لكن جدول مش في أي قايمة (زي `branches` و`company_settings` قبل ما يتضافوا)
   * كان بيغيب من الملف ومن `missing` مع بعض، فالملف يقول «كاملة» وهو ناقص جداول. القايمة دي بتتحقق
   * من الوجود نفسه، مش من العدّاد (١٨ ديسمبر ٢٠٢٦).
   */
  const mandatory = ["products", "customers", "invoices", "invoice_items", "payments", "branches", "company_settings"] as const;
  for (const t of mandatory) {
    if (!(t in backup) && !missing.includes(t)) missing.push(t);
  }
  const withIds = withStableIds(backup);
  for (const key of Object.keys(backup)) delete backup[key];
  Object.assign(backup, withIds);
  // نفس الطابور ونفس الشكل في النسختين: نسخة السيرفر كانت بتطلع من غير المستندات اللي لسه ما
  // اترفعتش، وملف بيشبه الكامل وهو ناقص هو اللي ضيّع شغل اليوم.
  const pendingUnread = await attachPending(backup);

  backup["_meta"] = {
    exported_at: new Date().toISOString(),
    version: 4,
    /**
     * **الحساب اللي طلّع الملف** (١٩ ديسمبر ٢٠٢٦). الـ`id`s عالمية على القاعدة، فصفوف لسه موجودة في
     * الحساب القديم كانت بتخلّي الحساب الجديد «يتخطى» كل حاجة ويقول «كان موجود عندك بالفعل» —
     * والحساب فاضي. المفتاح ده هو اللي بيخلّي الاسترجاع يعرف إنه في حساب تاني فيعيد الترقيم.
     */
    account_id: await currentAccountId(),
    // أرقام السندات بتمشي مع أي نسخة، من السيرفر أو من الجهاز.
    voucher_numbers: readVoucherNumbers(activeCompanyId() ?? "device"),
    /**
     * **أي شركة** (٢٠ ديسمبر ٢٠٢٦): النسخة بتتاخد من الشركة النشطة بس (RLS على `my_company_id()`)،
     * والاسترجاع بيرجع في الشركة النشطة وقت الاسترجاع. مستخدم عنده أكتر من شركة لو نقل الملف بينهم
     * كان بيرجع داتا شركة جوه شركة تانية من غير ما حد يقول. المفتاح ده هو اللي بيخلي الشاشة تقول.
     */
    company_id: activeCompanyId(),
    lines,
    skipped,
    device,
    missing,
    /**
     * **«كاملة» مش معناها إن الجداول موجودة، معناها إن كل فاتورة ليها بنود** (٢٧ ديسمبر ٢٠٢٦، نسخة
     * مينا: `complete: true` و٥١٠ سطر بند لـ١٠٬٨١٨ فاتورة — ومجموع البنود ٢١٩٬٠٣٦ مقابل ٣٠٬٦٧٧٬٧٤٦
     * في الفواتير). التغطية بتتحسب فوق في `lines`، وكانت بتتكتب في `_meta` وبس. مينا بياخد الملف على
     * إنه أمانه الوحيد، فالملف ما يقولش «كاملة» وهو ناقص.
     */
    complete:
      device.length === 0 &&
      missing.length === 0 &&
      !pendingUnread &&
      (lines.invoices === 0 || lines.coverage >= 1),
    ...(pendingUnread ? { pending_unread: true } : {}),
  };
  return backup;
}

/**
 * The line the backup screen shows after a file with skipped tables was shared, or null when every
 * table made it in. Kept here, next to the file it describes, so the words and the reason cannot
 * drift apart.
 */
/**
 * A file built while the connection was down is not the whole book: some tables came from the phone's
 * own copy and some could not be read at all. Anything that treats a backup as proof of safety - the
 * delete guard, a restore he expects to be complete - asks this first.
 */
/** عدد الصفوف اللي اتشالت من نسخة المندوب لأنها مالهاش مالك — للشفافية في الشاشة. */
export function omittedNoOwner(backup: object): number {
  const meta = (backup as { _meta?: { omitted_no_owner?: number } })["_meta"];
  const n = Number(meta?.omitted_no_owner ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function partialBackupWarning(backup: object): string | null {
  const meta = (backup as { _meta?: { complete?: boolean; device?: string[]; missing?: string[] } })["_meta"];
  if (!meta) return null;
  const device = meta.device ?? [];
  const missing = meta.missing ?? [];
  if (meta.complete !== false && device.length === 0 && missing.length === 0) return null;
  const parts: string[] = [];
  if (missing.length) parts.push(t("ناقص خالص: {tables}", { tables: tablesText(missing) }));
  if (device.length) parts.push(t("من كاش الموبايل: {tables}", { tables: tablesText(device) }));
  return t("النسخة دي ناقصة — {parts}.", { parts: parts.join(" · ") });
}

/** The Arabic name of a table in a backup file, and the table's own name when it is one we do not know. */
export const BACKUP_TABLE_LABELS: Record<string, string> = {
  // اسم المحل ورقمه: مش جدول على القاعدة، ومكانه `localStorage` — بس بيتقال بالعربي زي أي جدول.
  first_open: "اسم المحل ورقمه",
  mirror_log: "سجل مرايا الجهاز",
  products: "الأصناف",
  customers: "العملاء",
  suppliers: "الموردين",
  invoices: "الفواتير",
  invoice_items: "بنود الفواتير",
  payments: "السندات",
  expenses: "المصروفات",
  quotations: "عروض الأسعار",
  customer_visits: "الزيارات",
  cheques: "الشيكات",
  price_lists: "قوائم الأسعار",
  price_list_prices: "أسعار القوائم",
  product_categories: "الأقسام",
  warehouses: "المخازن",
  product_stock: "أرصدة المخازن",
  promotions: "العروض",
  stock_transfers: "التحويلات بين المخازن",
  rep_advances: "عهد المندوبين",
  orders: "الطلبات",
  wanted_items: "قايمة النواقص",
  member_targets: "أهداف المندوبين",
  activity_log: "سجل الحركة",
  company_members: "العضويات",
  activation_requests: "طلبات التفعيل",
  targets: "التارجت",
  app_settings: "الإعدادات",
  companies: "الشركة",
  returns: "المرتجعات",
};

export function backupTableLabel(table: string): string {
  const known = BACKUP_TABLE_LABELS[table];
  return known ? t(known) : table;
}

/**
 * أسماء الجداول اللي تتحط في جملة للمستخدم: كلها بالعربي.
 *
 * «ناقص خالص: invoices, products, parties» كانت بتحط أسماء جداول إنجليزي جوه جملة عربية
 * (٢٣ ديسمبر ٢٠٢٦). الجدول اللي مالهوش اسم عربي معروف بيتحسب عدّاد («٢ جدول تاني») بدل ما يطلع خام.
 */
export function tablesText(list: string[]): string {
  const named: string[] = [];
  let unknown = 0;
  for (const raw of list) {
    const label = BACKUP_TABLE_LABELS[raw] ? t(BACKUP_TABLE_LABELS[raw] as string) : "";
    if (label) named.push(label);
    else unknown++;
  }
  if (unknown > 0) named.push(t("{n} جدول تاني", { n: unknown }));
  return named.join("، ");
}

/**
 * What a backup file holds, read on the phone with no connection at all: the tables, how many
 * records in each, the date the copy was taken, and whether it was complete when it was made.
 * Nothing here touches the network, and nothing here changes a single row.
 */
export interface BackupInspection {
  exportedAt: string | null;
  version: number | null;
  /** Every table in the file with its record count, the biggest first. */
  tables: Array<{ table: string; rows: number }>;
  totalRows: number;
  complete: boolean | null;
  /** The line a copy taken without a connection deserves, or null when it holds everything. */
  warning: string | null;
}

export function inspectBackup(parsed: object): BackupInspection {
  const data = parsed as Record<string, unknown>;
  const meta = data["_meta"] as { exported_at?: unknown; version?: unknown; complete?: unknown } | null | undefined;
  const tables: Array<{ table: string; rows: number }> = [];
  let totalRows = 0;
  for (const [key, value] of Object.entries(data)) {
    if (key === "_meta" || !Array.isArray(value)) continue;
    tables.push({ table: key, rows: value.length });
    totalRows += value.length;
  }
  tables.sort((a, b) => b.rows - a.rows || a.table.localeCompare(b.table));
  return {
    exportedAt: typeof meta?.exported_at === "string" ? meta.exported_at : null,
    version: typeof meta?.version === "number" ? meta.version : null,
    tables,
    totalRows,
    complete: typeof meta?.complete === "boolean" ? meta.complete : null,
    warning: partialBackupWarning(parsed),
  };
}

export function skippedTablesWarning(skipped: string[]): string | null {
  if (skipped.length === 0) return null;
  return t("النسخة ناقصة جداول مش موجودة على الحساب: {tables}", { tables: tablesText(skipped) });
}

function backupName(when = new Date(), partial = false): string {
  // A file built without a connection is named as such: whoever opens it later can see at a glance
  // that it may be short.
  //
  // **التاريخ بتوقيت القاهرة، مش UTC.** نسخة ١:٣٠ ص يوم ١٩ بتوقيت القاهرة كانت بتتسمى ١٨ (UTC لسه
  // ٢٢:٣٠)، فاسم الملف يقول يوم غير اللي المستخدم شافه على الشاشة — ونسختين في نفس اليوم بيتصادموا
  // في الاسم (١٨ ديسمبر ٢٠٢٦). اليوم من `cairoDay`، والساعة من نفس اللحظة عشان الاسم يفضل فريد.
  const clock = when.toISOString().slice(11, 19).replace(/[:]/g, "-");
  return `sales-backup-${cairoDay(when)}T${clock}${partial ? "-partial" : ""}.json.gz`;
}

/**
 * The same file the app has always produced, ready to be shared or stored, with the tables that
 * are not on this account named beside it. A backup that skipped one is not silent any more.
 */
export interface BackupResult {
  file: File;
  /** Tables this account does not have at all (an older database). */
  skipped: string[];
  /** Tables read from the phone's own copy because the server could not be reached. */
  device: string[];
  /** Tables nothing could supply: the file is missing them, and it says so. */
  missing: string[];
  /**
   * The device could not read its own queue, so the documents that have not been sent yet are not
   * in this file. The screen says it out loud; a file that looks whole but is short is the worst
   * kind of backup.
   */
  pendingUnread?: boolean;
  complete: boolean;
}

/**
 * A page read that cannot hang: the deadline aborts the request and it fails like a dropped page,
 * which the caller already knows how to report. Without this the button spun for ever.
 */
async function withPageDeadline<T extends { abortSignal?: (s: AbortSignal) => T }>(
  query: T,
): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BACKUP_PAGE_TIMEOUT_MS);
  try {
    const timed = typeof query.abortSignal === "function" ? query.abortSignal(controller.signal) : query;
    return (await timed) as unknown as {
      data: unknown[] | null;
      error: { message: string } | null;
    };
  } catch (e) {
    return { data: null, error: { message: (e as Error)?.message || "backup page timed out" } };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * المستندات اللي لسه ما اترفعتش: كانت **غايبة عن الملف** لأن الملف بيقرا مرايا الجهاز بس،
 * والمستند اللي اتعمل أوفلاين بيفضل في الطابور مش في المرايا. ملف من غيرهم بيضيّع شغل اليوم اللي
 * اتعمل من غير نت — وهو كمان الفرق الوحيد بين أرقام الشاشة وأرقام السيرفر.
 *
 * بيتحفظ **للقراءة بس** (`_pending`)، والاسترجاع بيتخطاه: إعادة رفع مستندات من ملف قديم قرار
 * منفصل. ونسختين من الملف (الجهاز والسيرفر) بيشيلوه بنفس الشكل من الدالة دي — شكلين لنفس الحاجة
 * معناهم إن اللي بيقرا الملف لازم يعرف مين اللي كتبه.
 *
 * بترجّع `true` لما الطابور مش مقروء: الملف بيتعلّم ناقص، والشاشة بتقول كده بدل ما تعلن نجاح.
 */
/**
 * **شكل الطابور على الجهاز، مفتاح مفتاح** (٢٨ ديسمبر ٢٠٢٦): بيعدّ الصفوف الخام في كل مفتاح
 * (`oqueue-v2:<user>:*` · `oqueue-v1:<user>` · `owrites-v1:<user>`) وعدد اللي `parseQueue` بيقبلها.
 * الاتنين مطلوبين: مفتاح فيه صفوف خام و`parsed: 0` معناه صفوف على شكل تاني — وده عيب في حد ذاته.
 */
export function queueKeyCounts(uid: string | null | undefined): Record<string, { raw: number; parsed: number }> {
  const out: Record<string, { raw: number; parsed: number }> = {};
  if (!uid || typeof localStorage === "undefined") return out;
  const prefixes = [`oqueue-v2:${uid}:`, `oqueue-v1:${uid}`, `owrites-v1:${uid}`];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !prefixes.some((pre) => key === pre || key.startsWith(pre))) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      let rawCount = 0;
      try {
        const list = JSON.parse(raw) as unknown;
        rawCount = Array.isArray(list) ? list.length : 0;
      } catch {
        rawCount = 0;
      }
      out[key] = { raw: rawCount, parsed: parseQueue(raw).length };
    }
  } catch {
    // تخزين مش قابل للّف: اللي اتقرا بيتكتب، والباقي بيتقال في `missing`.
  }
  return out;
}

async function attachPending(backup: Record<string, unknown>): Promise<boolean> {
  try {
    // من الجهاز بس: `lastUserId` بيسأل Supabase لما التخزين فاضي، ونسخة الجهاز ممنوع تنادي الشبكة.
    const uid = await lastUserId();
    const queued = uid ? readQueue(uid) : [];
    const pendingWrites = uid ? readWrites(uid) : [];
    /**
     * **كل مفاتيح الطابور، مش مفتاح واحد** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة): المفتاح
     * `oqueue-v2:<user>:<company>` مقيّد بالشركة، والتصدير كان بيقرا نطاق واحد — فلو الشركة على
     * الجهاز اتغيّرت أو النطاق مش محلول، الصفوف تبقى في مفتاح تاني والملف يقول `invoices: []`.
     * وده بالظبط اللي ممكن يكون شايل بنود الـ١٠ فواتير على تليفون مينا.
     */
    /**
     * **العدّاد بيعدّ الصفوف الخام، مش اللي `parseQueue` بيقبلها** (٢٨ ديسمبر ٢٠٢٦، بوابة: مفتاح فيه
     * صف فعليًا والعدّاد قال ٠). `parseQueue` بيرمي أي صف مش `{localId, invoice, items}` — وده نفسه
     * العيب اللي بيسقّط الشاشات — فالعدّاد لازم يقول الاتنين: كام صف في المفتاح، وكام واحد مقبول.
     */
    const extra = queueKeyCounts(uid);
    {
      const seen = new Set(queued.map((q) => q.localId));
      for (const key of Object.keys(extra)) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const fresh = parseQueue(raw).filter((q) => !seen.has(q.localId));
        for (const q of fresh) seen.add(q.localId);
        if (fresh.length > 0) queued.push(...fresh);
      }
    }
    if (queued.length || pendingWrites.length) {
      backup["_pending"] = {
        at: new Date().toISOString(),
        invoices: queued,
        writes: pendingWrites,
        // أسماء المفاتيح وأعدادها: عشان اللي يفتح الملف يشوف الطابور كان فين.
        queue_keys: extra,
      };
    }
    return false;
  } catch {
    // الطابور مش مقروء. الملف بيمشي (نسخة ناقصة أحسن من مفيش نسخة)، **بس بيتعلّم ناقص**:
    // ملف بيشبه الكامل وفيه مستندات ناقصة أخطر من مفيش ملف — اللي بيرجّعه بيثق فيه.
    return true;
  }
}


/**
 * **حركات إصلاح المخزون بتخرج في الملف، وما بتترفعش للسيرفر** (٢٢ ديسمبر ٢٠٢٦).
 *
 * قرار مينا: النسخة الاحتياطية تشيل **كل حاجة** — مينفعش حد يقول النسخة ناقصة. لكن الحركات دي
 * (`kind: 'invoice'`) مش موجودة في جدول السيرفر (الـcheck constraint فيه أربعة أنواع بس)، فلو
 * اتبعتت في دفعة الاسترجاع السيرفر يرفضها. الفلترة بتحصل **وقت الإرسال** بس: الملف كامل، والجهاز
 * بيسترجعها، والسيرفر ما بيشوفهاش — ومسار إصلاح المخزون بيبنيها تاني من الفواتير.
 */
export function withoutReconcileMovements(tables: Record<string, unknown>): Record<string, unknown> {
  const rows = tables["stock_movements"];
  if (!Array.isArray(rows)) return tables;
  return { ...tables, stock_movements: rows.filter((r) => (r as { kind?: string } | null)?.kind !== "invoice") };
}

/**
 * **الملف بيتكتب على الماشي، مش نص واحد ٥٥ ميجا** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * القياس على نسخة مينا: `invoices` ١٠٬٨٣٢ صف = 32.2 ميجا، و`invoice_items` ٥٤٬٢٨٧ = 24.2 ميجا،
 * والمجموع 55.8 ميجا. الطريقة القديمة كانت بتبني **نص واحد** بالحجم ده، وبعدها تضغطه — يعني نص
 * ٥٦ ميجا + نسخته في الذاكرة (~١١٢ ميجا قفزة) قبل أول بايت يتكتب. على تليفون ده إما بطء شديد أو
 * `Out of memory`.
 *
 * هنا: كل جدول بيتحوّل شرايح (٢٥٠ صف)، وكل شريحة بتتبعت للمضغّط على طول، والمضغّط بيطلع بايتات
 * لـ`parts`. الذاكرة القصوى = أكبر شريحة، مش الملف كله. والنتيجة نفس صيغة JSON بالحرف، فالملفات
 * القديمة والجديدة بتتقرا بنفس الكود.
 */
async function gzipJsonStream(backup: Record<string, unknown>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const pump = (async () => {
    const reader = stream.readable.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) parts.push(value as Uint8Array);
    }
  })();
  const put = async (text: string) => {
    await writer.write(new TextEncoder().encode(text));
  };
  await put("{");
  let firstKey = true;
  for (const [key, value] of Object.entries(backup)) {
    if (!firstKey) await put(",");
    firstKey = false;
    await put(`${JSON.stringify(key)}:`);
    if (Array.isArray(value) && value.length > STREAM_SLICE) {
      await put("[");
      for (let i = 0; i < value.length; i += STREAM_SLICE) {
        if (i > 0) await put(",");
        await put(JSON.stringify(value.slice(i, i + STREAM_SLICE)).slice(1, -1));
      }
      await put("]");
    } else {
      await put(JSON.stringify(value) ?? "null");
    }
  }
  await put("}");
  await writer.close();
  await pump;
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/** عدد الصفوف في الشريحة الواحدة وقت التصدير. ٢٥٠ صف من الفواتير ≈ ٧٤٠ كيلو نص. */
const STREAM_SLICE = 250;

export async function backupFile(onProgress?: (p: BackupProgress) => void): Promise<BackupResult> {
  const backup = await buildBackup(onProgress);
  const meta = backup["_meta"] as
    | { skipped?: string[]; device?: string[]; missing?: string[]; complete?: boolean; pending_unread?: boolean }
    | undefined;
  const device = meta?.device ?? [];
  const missing = meta?.missing ?? [];
  /**
   * **البثّ المقسّم رجع** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة بعد الرجوع عنه): التصدير ما خلصش في ٧٣ ولا
   * ٩٥ ثانية على الراس اللي شاله، وبالبثّ خلّص في **٢٫٢ و٢٫٧ ثانية**. و«شاشة /backup فاضية» كان
   * سيرفر ستاتيك قديم ماسك البورت (٢٨ ملف 404)، مش الكود. فالرجوع كان غلط واتصلح.
   */
  const bytes = await gzipJsonStream(backup);
  const pendingUnread = meta?.pending_unread === true;
  const complete = meta?.complete ?? (device.length === 0 && missing.length === 0 && !pendingUnread);
  const file = new File([bytes as unknown as BlobPart], backupName(new Date(), !complete), {
    type: "application/gzip",
  });
  return { file, skipped: meta?.skipped ?? [], device, missing, pendingUnread, complete };
}

/**
 * The same backup, built from the phone alone: no request goes out at all.
 *
 * This is the copy a shopkeeper can take in the street with the phone in airplane mode, and it is
 * the one the screen now offers first. Every table comes from the device's own mirror of the app's
 * lists, and the invoice lines come with it, so the file holds the whole paper. A table the phone
 * has never downloaded is named in `missing` — the file is then marked short and the screen says so
 * instead of handing him a copy that looks complete.
 */
/**
 * **بنود الفواتير اللي لسه في الطابور** (٢٨ ديسمبر ٢٠٢٦، بوابة: ١٦ فاتورة محلية بلا بنود في الملف).
 *
 * الفواتير المحلية (`L-CS-167xx` · `L-CR-167xx`) بنودها في **صف الطابور** (`q.items`)، ومستندها
 * (`invoice:<id>`) ممكن يكون في نطاق تاني أو لسه ما اتكتبش. التصدير كان بيبني `invoice_items` من
 * صفوف المستندات بس، فبنود الـ١٦ فاتورة دي تطلع صفر والباقي (١٠٬٤٥٦) عادي.
 *
 * الدالة دي بتاخد صفوف الطابور وترجّع بنودها بصيغة صفوف `invoice_items`، مربوطة بمعرّف الفاتورة.
 */
export function invoiceItemsFromQueue(
  queue: Array<{ localId?: string; kind?: string; invoice?: { id?: string | null } | null; items?: unknown[] | null }>,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const q of queue) {
    if (!q || q.kind === "update") continue;
    const invoiceId = String(q.invoice?.id ?? q.localId ?? "");
    const items = Array.isArray(q.items) ? q.items : [];
    for (const line of items) {
      if (!line || typeof line !== "object") continue;
      const row = line as Record<string, unknown>;
      out.push(row["invoice_id"] ? row : { ...row, invoice_id: invoiceId });
    }
  }
  return out;
}

/**
 * **تغطية بنود النسخة — من نفس مصدر التصدير** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «مصدر واحد للبنود
 * بيُستخدم في التصدير وفي عدّاد التغطية»).
 *
 * الشاشة كانت بتعدّ من `linesOnDevice` (مرآة التقارير) والتغطية من علامة `localStorage`، والتصدير
 * من `deviceRows` — تلاتة مصادر برقم واحد مطلوب. الدالة دي بتعدّ من **نفس** `deviceRows` اللي الملف
 * بيتبني منها (وما بتحسبش شيئًا من عندها)، فالرقم على الشاشة = الرقم في الملف.
 */
export async function invoiceLinesCoverage(
  uid?: string | null,
): Promise<{ invoices: number; covered: number; rows: number }> {
  try {
    const invoices = ((await deviceRows("invoices")) ?? []) as Array<{ id?: unknown }>;
    const lines = ((await deviceRows("invoice_items")) ?? []) as Array<{ invoice_id?: unknown }>;
    const ids = invoices.map((row) => String(row?.id ?? "")).filter(Boolean);
    const withLines = new Set(lines.map((row) => String(row?.invoice_id ?? "")).filter(Boolean));
    return { invoices: ids.length, covered: ids.filter((id) => withLines.has(id)).length, rows: lines.length };
  } catch {
    return { invoices: 0, covered: 0, rows: 0 };
  }
}

/** تغطية البنود على الجهاز من العلامة المحلية — بلا أي سؤال للسيرفر. */
export function readItemsCoverage(uid: string | null | undefined): { expected: number; rows: number; complete: boolean } {
  if (!uid || typeof localStorage === "undefined") return { expected: 0, rows: 0, complete: false };
  try {
    const raw = localStorage.getItem(`items-coverage:v1:${uid}`);
    if (!raw) return { expected: 0, rows: 0, complete: false };
    const parsed = JSON.parse(raw) as { expected?: number; rows?: number };
    const expected = Number(parsed.expected ?? 0);
    const rows = Number(parsed.rows ?? 0);
    return { expected, rows, complete: expected > 0 && rows >= expected };
  } catch {
    return { expected: 0, rows: 0, complete: false };
  }
}

/**
 * **كل بنود الفواتير على الجهاز، مش اللي اتفتحت بس** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤).
 *
 * الميرور بيحفظ بنود الفواتير اللي المستخدم فتحها. قبل بناء النسخة، الدالة دي بتنزّل **كل** الصفوف
 * من السيرفر صفحة ورا صفحة (١٠٠٠ في الصفحة، بلا سقف) وبتدمجهم في ميرور `invoice_items` بالمعرّف.
 * النسخة نفسها بتفضل بتقرا من الجهاز، فلو النت قطع في النص، الملف بيطلع بالنص اللي وصل — والميتا
 * بتقول كده (`items_expected` و`items_in_device`) بدل ما تدّعي الكمال.
 */
export async function fillInvoiceItemsMirror(
  onProgress?: (rows: number, expected: number) => void,
): Promise<{ rows: number; expected: number }> {
  const uid = (await lastUserId()) ?? undefined;
  if (!uid) return { rows: 0, expected: 0 };
  /**
   * **الجهاز المحلي ما بينزّلش بنود من سيرفر مش موجود** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc367:
   * «تنزيل بنود الفواتير» واقف على «٠ من ٢» ٣٠ ثانية ومبيكملش — ونفس الوقفة بتسيب `doc_counts`
   * صفر ورصيد المورد صفر والنسخة الاحتياطية مش بتتعمل).
   *
   * في الوضع المحلي المصدر هو الجهاز: بنود الميرور هي البنود، والعدّاد بيعدّها هي، ومن غير أي
   * محاولة شبكة ولا انتظار.
   */
  if (isLocalOnly()) {
    /**
     * **البنود بتيجي من صفوف المستندات** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc373: التصدير واقف على
     * «0 من 3» بنود). قايمة `invoice_items` مفيش حد بيكتبها في الوضع المحلي — الحفظ بيكتب البنود
     * جوّه صف الفاتورة (`invoice:<id>`). فالميرور كان بيتقري فاضي والتصدير يطلع من غير بنود.
     * بنجمّعها من الصفوف، وبنكتبها في `invoice_items` كمان عشان أي قارئ قديم يلاقيها.
     */
    /**
     * **المرآة ما تنقصش أبدًا** (٢٨ ديسمبر ٢٠٢٦، P0: بنود فواتير مينا نزلت من ٥٤٬٢٩٨ لـ٥١٠ سطر).
     *
     * الكود كان بيبني البنود من صفوف المستندات (`invoice:<id>`) **ويكتبها فوق المرآة كلها**. وصف
     * المستند بيتكتب مع الحفظ أو التعديل بس، فالفواتير المستوردة القديمة مالهاش صف مستند ⇒ أول
     * تصدير في الوضع المحلي استبدل ٥٤٬٢٩٨ سطر بالـ٥١٠ اللي على الصفوف. (الحد الفاصل ١٣/١٢ كان
     * بالحرف بداية اللي ليه صف مستند.)
     *
     * القاعدة دلوقتي: **تزوّد الناقص بس، ومتمسحش صف موجود**. صف مستند بلا بنود ما بيمسحش صفوف
     * المرآة، والمرآة الأكبر بتفضل زي ما هي.
     */
    const fromDocs = await invoiceItemsFromDocuments(uid).catch(() => []);
    /**
     * **وبنود الطابور كمان** (٢٨ ديسمبر ٢٠٢٦، بوابة: ١٦ فاتورة محلية بلا بنود في الملف). الفاتورة
     * المحلية بنودها في صف الطابور، ومستندها ممكن يكون في نطاق تاني — فمن غير السطر ده الملف يطلع
     * ناقص ١٦ فاتورة كاملة وهو بيقول «كاملة».
     */
    const fromQueue = invoiceItemsFromQueue(readQueue(uid) as never);
    const existing = await readOfflineEntry<unknown[]>("invoice_items", uid).catch(() => undefined);
    const base = Array.isArray(existing) ? existing : [];
    const have = new Set(base.map((row) => String((row as { id?: unknown })?.id ?? "")).filter(Boolean));
    const added = [...fromDocs, ...fromQueue].filter((row) => {
      const id = String((row as { id?: unknown })?.id ?? "");
      // بند بلا معرّف: المفتاح بيبقى الفاتورة + الكمية + السعر، عشان ما يتكررش بين المستند والطابور.
      const key =
        id ||
        `${String((row as { invoice_id?: unknown }).invoice_id ?? "")}|${String((row as { product_id?: unknown }).product_id ?? "")}|${String((row as { qty?: unknown }).qty ?? "")}|${String((row as { price?: unknown }).price ?? "")}`;
      if (!key || have.has(key)) return false;
      have.add(key);
      return true;
    });
    /**
     * **الفاتورة اللي مستندها في نطاق تاني** (٢٨ ديسمبر ٢٠٢٦، بوابة: ٨ فواتير محلية —
     * `L-CS-16727` · `16730` · `16731` · `16732` · `16734` · `16735` · `16737` · `L-CR-16729` —
     * مستندها على الجهاز فيه بند، والملف طالع بصفر). السبب: `invoiceItemsFromDocuments` بتقرا نطاق
     * الكاش الحالي، وبترجع لبقية النطاقات **بس لما القراءة الأولى تطلع فاضية** — وهنا مش فاضية
     * (١٠٬٤٥٦ مستند)، فمستندات النطاق التاني ما بتتقريش.
     *
     * الحل: بعد الدمج، اللي لسه بلا بنود بنقرا مستنده **بمفتاحه** من أي نطاق (`readOfflineEntryAnyName`).
     * العدد صغير (الفواتير بلا بنود بس)، فالتكلفة حفنة قراءات مش مسح كامل.
     */
    const withLines = new Set([...base, ...added].map((row) => String((row as { invoice_id?: unknown }).invoice_id ?? "")).filter(Boolean));
    const listed = (await readOfflineEntry<Array<{ id?: string | null }>>("invoices", uid).catch(() => undefined)) ?? [];
    const missing = listed
      .map((row) => String((row as { id?: unknown })?.id ?? ""))
      .filter((id) => id && !withLines.has(id))
      .slice(0, 500);
    const rescued: Array<Record<string, unknown>> = [];
    for (const id of missing) {
      const doc = (await readOfflineEntryAnyName<{ invoice_items?: unknown[] }>(`invoice:${id}`, uid).catch(
        () => undefined,
      )) as { invoice_items?: unknown[] } | undefined;
      const lines = Array.isArray(doc?.invoice_items) ? doc!.invoice_items! : [];
      for (const line of lines) {
        if (!line || typeof line !== "object") continue;
        const row = line as Record<string, unknown>;
        rescued.push(row["invoice_id"] ? row : { ...row, invoice_id: id });
      }
    }
    if (rescued.length > 0) {
      const seenKeys = new Set(
        [...base, ...added].map((row) =>
          String((row as { id?: unknown })?.id ?? "") ||
          `${String((row as { invoice_id?: unknown }).invoice_id ?? "")}|${String((row as { product_id?: unknown }).product_id ?? "")}|${String((row as { qty?: unknown }).qty ?? "")}|${String((row as { price?: unknown }).price ?? "")}`,
        ),
      );
      for (const row of rescued) {
        const key =
          String(row["id"] ?? "") ||
          `${String(row["invoice_id"] ?? "")}|${String(row["product_id"] ?? "")}|${String(row["qty"] ?? "")}|${String(row["price"] ?? "")}`;
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        added.push(row);
      }
    }
    if (added.length > 0) {
      await writeOfflineEntryOnly(uid, "invoice_items", {
        data: [...base, ...added],
        savedAt: Date.now(),
        queryKey: ["invoice_items"],
      } as never).catch(() => undefined);
    }
    const n = base.length + added.length;
    onProgress?.(n, n);
    return { rows: n, expected: n };
  }
  const coverageKey = `items-coverage:v1:${uid}`;
  const cursorKey = `items-cursor:v1:${uid}`;
  /**
   * **مرة واحدة، وتكمّل من حيث وقفت** (٢٣ ديسمبر ٢٠٢٦، مينا: «٦٧٤٣١ سطر على نت بطيء»).
   * - لو البنود كلها موجودة: مفيش أي تنزيل تاني (العلامة المحلية بتقول كده).
   * - لو النت قطع في النص: المؤشر (`items-cursor`) بيقول آخر صفحة وصلت، والمرة الجاية بتكمل منها،
   *   مش من الأول.
   * - والكتابة على الجهاز بتحصل كل ٢٠ ألف صف: اللي نزل بيتحفظ، مش يستنى الآخر.
   */
  const saved = readItemsCoverage(uid);
  if (saved.complete && saved.expected > 0) {
    onProgress?.(saved.rows, saved.expected);
    return { rows: saved.rows, expected: saved.expected };
  }
  const counted = (await withPageDeadline(
    supabase.from("invoice_items" as never).select("id", { count: "exact", head: true }),
  ).catch(() => null)) as { count?: number } | null;
  const expected = Number(counted?.count ?? saved.expected ?? 0);
  const existing = await readOfflineEntry<unknown>("invoice_items", uid).catch(() => undefined);
  const byId = new Map<string, unknown>();
  for (const row of Array.isArray(existing) ? existing : []) {
    const id = (row as { id?: unknown })?.id;
    if (typeof id === "string" && id) byId.set(id, row);
  }
  let from = 0;
  try {
    from = Number(localStorage.getItem(cursorKey) ?? 0) || 0;
  } catch {
    from = 0;
  }
  const flush = async (cursor: number) => {
    await writeOfflineEntryOnly(uid, "invoice_items", {
      data: [...byId.values()],
      savedAt: Date.now(),
      queryKey: ["invoice_items"],
    } as never).catch(() => undefined);
    try {
      localStorage.setItem(cursorKey, String(cursor));
      localStorage.setItem(
        coverageKey,
        JSON.stringify({ expected: Math.max(expected, byId.size), rows: byId.size, at: Date.now() }),
      );
    } catch {
      /* العلامة مساعدة */
    }
  };
  let sinceFlush = 0;
  for (;;) {
    /**
     * **صفحة فشلت ≠ نهاية التنزيل** (٢٤ ديسمبر ٢٠٢٦): الحلقة كانت بتقف عند أول صفحة تفشل، فميرور
     * مينا وقف عند ٢٠٠٠ بند من ٦٧٬٤٣١ — والنسخة الاحتياطية طلعت بـ٢٠٠٠ بند لـ١٠٧٣٤ فاتورة وهي
     * بتقول «تمت». بنعيد الصفحة ٣ مرات بمهلة قبل ما نقف، واللي نزل بيتحفظ زي ما هو.
     */
    let page: Awaited<ReturnType<typeof readTablePage>> | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      page = await readTablePage("invoice_items", from).catch(() => null);
      if (page && !page.error) break;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
    const data = page && !page.error ? (page.data ?? []) : null;
    // صفحة فشلت بعد ٣ محاولات (نت قطع): بنقف ونحتفظ باللي نزل — المرة الجاية بتكمّل من نفس المكان.
    if (!data || data.length === 0) break;
    for (const row of data) {
      const id = (row as { id?: unknown })?.id;
      if (typeof id === "string" && id) byId.set(id, row);
    }
    from += data.length;
    sinceFlush += data.length;
    onProgress?.(byId.size, Math.max(expected, byId.size));
    if (sinceFlush >= 20_000) {
      await flush(from);
      sinceFlush = 0;
    }
    if (data.length < 1000) break;
  }
  await flush(from);
  return { rows: byId.size, expected: Math.max(expected, byId.size) };
}

/**
 * **«ناقص» = عليه صفوف على الجهاز ومش في الملف** (٢٤ ديسمبر ٢٠٢٦): الجدول الفاضي على جهاز نضيف
 * مش نقص، ولو سجّلناه ناقص كل نسخة هتقول «ناقصة» للأبد ومينا يبطّل يثق فيها.
 */
/**
 * **الإعدادات بتتقرا من كل مصدر ممكن** (٢٥ ديسمبر ٢٠٢٦، قياس vc319: ملف كامل ٢٨٣ سجل بلا
 * `app_settings`، والتذييل واسم الشركة مش في الملف).
 *
 * `lastUserId()` مش دايماً نفس المستخدم اللي الإعدادات اتحفظت تحته (جهاز فيه جلسة محلية وحساب قديم،
 * أو مستخدم اتغيّر بعد آخر كتابة). فالمفتاح بيتقرا بمعرّف آخر كتابة، وبمعرّف الجلسة، وبلا معرّف —
 * وأول واحد بيرجّع صفوف هو اللي بيتحط في الملف. **الإعدادات أغلى من إنها تضيع على تخمين معرّف.**
 */
async function readSettingsRows(): Promise<Record<string, unknown> | unknown[] | undefined> {
  const candidates: Array<string | undefined> = [];
  try {
    candidates.push((await lastUserId()) ?? undefined);
  } catch {
    /* مفيش معرّف محفوظ */
  }
  try {
    const sessionUser = storedUserId();
    if (sessionUser) candidates.push(sessionUser);
  } catch {
    /* جلسة مش متاحة */
  }
  candidates.push(undefined);
  for (const uid of candidates) {
    const row = await readOfflineEntryAnyName<Record<string, unknown> | unknown[]>(settingsEntryName(activeCompanyId()), uid).catch(() => undefined);
    if (row) return row;
  }
  return undefined;
}

async function honestMissing(missing: string[]): Promise<string[]> {
  const uid = (await lastUserId()) ?? undefined;
  const out: string[] = [];
  for (const t of missing) {
    const key = t === "app_settings" ? settingsEntryName(activeCompanyId()) : (DEVICE_COPIES[t] ?? t);
    const rows = await readOfflineEntryAnyName<unknown>(key, uid).catch(() => undefined);
    const count = Array.isArray(rows) ? rows.length : rows ? 1 : 0;
    if (count > 0) out.push(t);
  }
  return out;
}

export async function buildDeviceBackup(
  onProgress?: (p: BackupProgress) => void,
): Promise<Record<string, unknown>> {
  const backup: Record<string, unknown> = {};
  // Two different gaps, said differently: a table the app mirrors and the phone has not downloaded
  // yet (the copy is short today and can be whole tomorrow), and a table that never lives on the
  // phone at all (companies, memberships, the activity log) — only the server copy carries those.
  const missing: string[] = [];
  const unavailable: string[] = [];
  /**
   * **الوضع المحلي بيتحدد قبل كتابة الملف** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): الفلاج كان بيتقرا بعد ما `_meta`
   * اتكتبت، فالميتا كانت بتحمل قايمة «ناقص» بجداول سيرفر مش موجودة أصلًا، والملف يقول `complete:false`
   * والشاشة تقول «بتشمل كل بيانات الجهاز». التناقض ده أخطر من النقص نفسه.
   */
  const localOnly = isLocalOnly();
  const tables = [...TABLES, ...EXTRA_TABLES, ...REFERENCE_TABLES, ...LOCAL_KEY_TABLES];
  const total = tables.length;
  let done = 0;
  for (const t of tables) {
    onProgress?.({ table: t, rows: 0, tablesDone: done, tablesTotal: total });
    const rows = await deviceRows(t).catch(() => undefined);
    if (rows) backup[t] = rows;
    else if (DEVICE_COPIES[t] || t === "invoice_items") {
      /**
       * **الجدول الفاضي بيتكتب فاضي، مش بيغيب** (٢٧ ديسمبر ٢٠٢٦، مراجع الفلوس: التطبيق قال للمستخدم
       * «الملف مش شايل: الإعدادات · المصروفات · عروض الأسعار · الزيارات · الشيكات · قوايم الأسعار
       * وأسعارها · عهد المندوبين · العروض · المخازن · أرصدة المخازن · التحويلات · الطلبات»).
       *
       * الجدول اللي مالهوش صفوف كان بيتشال من الملف خالص، والاسترجاع بيعتبر الجدول الغايب «ناقص»
       * — يعني نسخة سليمة تمامًا بتقول لمينا إنها ناقصة، وأسوأ: مستحيل يفرّق بين «مالهوش صفوف»
       * و«ضاع». المفتاح بيتكتب بقايمة فاضية: **الجدول اتقرا، ونتيجته صفر** — وده كلام مختلف عن
       * «مش موجود».
       */
      backup[t] = [];
      /**
       * **الجدول الفاضي مش «ناقص»** (٢٤ ديسمبر ٢٠٢٦): على جهاز نضيف معظم الجداول مالهاش صفوف،
       * وكانت كلها بتتسجل `missing` فالنسخة تقول «ناقصة» للأبد. الناقص = جدول **عليه صفوف على
       * الجهاز** ومش في الملف.
       */
      const onDevice = await readOfflineEntry<unknown>(DEVICE_COPIES[t] ?? t, (await lastUserId()) ?? undefined).catch(() => undefined);
      const count = Array.isArray(onDevice) ? onDevice.length : onDevice ? 1 : 0;
      if (count > 0) missing.push(t);
    } else unavailable.push(t);
    done += 1;
    onProgress?.({ table: t, rows: rows?.length ?? 0, tablesDone: done, tablesTotal: total });
  }
  /**
   * **الإعدادات بمفتاح المستخدم** (٢٥ ديسمبر ٢٠٢٦، vc287): `readOfflineEntry` من غير معرّف مستخدم
   * بتقرا نطاق تاني (فاضي)، فـ`app_settings` كانت تطلع «ناقصة» في كل نسخة والملف يقول
   * `complete: false` رغم إن الإعدادات على الجهاز.
   */
  const saved = await readSettingsRows();
  const settingsRows = Array.isArray(saved) ? saved : saved ? [saved] : [];
  if (settingsRows.length) backup["app_settings"] = settingsRows.map((r) => withoutSecrets(r as Record<string, unknown>));
  else missing.push("app_settings");
  // Where the lines in this file came from and how old they are: this copy is taken off the phone
  // alone, so the source is the phone's mirror and the date is when that mirror was last written -
  // not when the file was made. Anyone holding the file can tell how fresh the paper is.
  const linesMirror = await readLinesMirror().catch(() => undefined);
  const linesRows = Array.isArray(backup["invoice_items"]) ? (backup["invoice_items"] as unknown[]).length : 0;
  /** الطابور مش مقروء؟ الملف بيتعلّم ناقص، والشاشة بتقول كده بدل ما تعلن نجاح. */
  const pendingUnread = await attachPending(backup);
  /**
   * **`complete` بيتقرا من الملف نفسه** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤، مينا: «اتأكد بالفحص على الملف نفسه،
   * مش بمتغير»). الجداول اللي المفروض تكون في النسخة بتتأكد من **الكائن اللي هيتكتب**: جدول غايب
   * من الملف = ناقص، حتى لو الكود افتكره اتقرا. القايمة بتتكتب في الميتا كمان عشان اللي يفتح
   * الملف يشوف بعينه إيه اللي اتأكد وإيه اللي غايب.
   */
  const requiredInFile = tables.filter((t) => DEVICE_COPIES[t] || t === "invoice_items");
  const absentFromFile = requiredInFile.filter((t) => !(t in backup));
  for (const t of absentFromFile) if (!missing.includes(t)) missing.push(t);
  /** القايمة الصادقة: اللي عليه صفوف على الجهاز ومش في الملف. */
  /**
   * **جدول أساسي غايب = التصدير يفشل بصوت عالي** (٢٥ ديسمبر ٢٠٢٦): على vc296 الجدول `products`
   * اختفى والملف اتحفظ باسم `-partial` وكأنه نسخة. **نسخة ناقصة أسوأ من مفيش نسخة، لأنها بتطمّن.**
   * الجداول دي لو غابت، الملف ما بيتكتبش خالص — والشاشة تقول السبب.
   */
  const CORE_TABLES = ["products", "invoices", "invoice_items", "customers", "suppliers", "payments"] as const;
  const coreMissing = CORE_TABLES.filter((t) => !Array.isArray(backup[t]));
  if (coreMissing.length > 0) {
    throw new Error(
      t("النسخة ما اتعملتش — جداول أساسية ناقصة: {tables}", { tables: coreMissing.join(" · ") }),
    );
  }
  /**
   * **«ناقص» = مش في الملف فعلًا** (٢٥ ديسمبر ٢٠٢٦، ملف vc322: فيه `products` و`stock_movements`،
   * و`missing` لسه فيه `app_settings`). القايمة كانت بتتحسب من قراءة تانية للجهاز مش من الملف نفسه،
   * فأي فرق بين القراءتين بيطلع تقرير كاذب. الحكم بقى على الملف: **الجدول اللي في الملف مش ناقص**.
   */
  const honest = (await honestMissing(missing)).filter((t) => !(t in backup));
  backup["_meta"] = {
    exported_at: new Date().toISOString(),
    version: 4,
    skipped: [],
    device: [],
    unavailable,
    // **اللي مش على الموبايل خالص، مكتوب بالاسم في الملف.** `complete` بتسأل عن `missing` بس
    // (اللي كان المفروض ينزل ومش نازل) — وده مقصود: جداول زي `companies` و`company_members`
    // مالهاش وجود على الموبايل أصلًا، فلو دخلوا في `complete` كل نسخة جهاز تبقى «ناقصة» والنسخة
    // اليومية توقف. اللي بيقرا الملف يشوف القايمة دي ويعرف إنها على السيرفر بس.
    server_only: unavailable,
    // أي شركة: نسخة الجهاز بتتاخد من الشركة النشطة، والاسترجاع بيرجع في النشطة وقت الاسترجاع.
    company_id: activeCompanyId(),
    complete: honest.length === 0 && !pendingUnread,
    // إثبات من الملف: الجداول المطلوبة اللي اتأكد وجودها، واللي غاب منها.
    checked_in_file: requiredInFile.length - absentFromFile.length,
    absent_from_file: absentFromFile,
    missing: honest,
    /**
     * **`items_expected` ما يبقاش `null`** (٢٤ ديسمبر ٢٠٢٦): الرقم ده اللي بيقول للمستخدم «الملف فيه
     * كام من كام». لما عدد السيرفر مش معروف، بنكتب اللي على الجهاز ونقول مصدره.
     */
    items_expected: linesRows,
    items_expected_source: "device",
    /**
     * **عدد صفوف كل جدول جوه الملف** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): أي حد يفتح النسخة يشوف بعينه إن
     * البنود ٦٤٢٠٠ مش ٢٠٠٠، من غير ما يعدّ ولا يثق في كلام الشاشة.
     */
    rows_per_table: Object.fromEntries(
      Object.entries(backup)
        .filter(([k]) => k !== "_meta")
        .map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]),
    ),
    // علامة صريحة في الملف نفسه: أي حد يفتحه يعرف إن المستندات اللي لسه ما اتبعتتش مش جواه.
    ...(pendingUnread ? { pending_unread: true } : {}),
    source: "device",
    /**
     * **أرقام السندات** (٢٤ ديسمبر ٢٠٢٦): الرقم بيتولّد على الجهاز، فلو ما مشيش مع النسخة، السند
     * اللي اترجع على جهاز جديد بياخد رقم تاني والورق اللي طلع قبل كده ما بقاش له مقابل.
     */
    voucher_numbers: readVoucherNumbers(activeCompanyId() ?? "device"),
    lines: {
      source: linesRows ? "device" : "none",
      at: linesMirror?.savedAt ? new Date(linesMirror.savedAt).toISOString() : null,
      rows: linesRows,
    },
  };
  return backup;
}

/** The device-only copy, as a file ready to share. Nothing here can touch the network. */
/**
 * **النسخة بتتكتب جدول جدول** (٢٢ ديسمبر ٢٠٢٦، مينا: «البرنامج بيطلع من نفسه ويقفل»).
 *
 * البناء القديم كان بيلم ~٢٥ جدول ككائنات JS في الرام، وبعدين `JSON.stringify` بيحوّلهم **سطر واحد**،
 * وبعدين الضغط بياخد نسخة تالتة. على جهازه ده كان ٤٩٧ ميجا، وأندرويد قتل العملية من غير أي خطأ.
 *
 * هنا: كل جدول بيتقرا، بيتحوّل نص، بيتكتب على الضغط، **ويتشال من الرام** قبل اللي بعده. القاعدة
 * كلها مش موجودة في الرام في لحظة واحدة أبدًا — أكبر حاجة موجودة في أي لحظة هي أكبر جدول لوحده.
 * الملف الناتج نفسه JSON مضغوط بنفس الشكل، فالاسترجاع ما بيفرقش.
 */
async function streamBackupFile(
  produce: (write: (key: string, value: unknown) => Promise<void>) => Promise<void>,
): Promise<Blob> {
  const parts: BlobPart[] = [];
  const encoder = new TextEncoder();
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const pumped = (async () => {
    const reader = stream.readable.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) parts.push(value as unknown as BlobPart);
    }
  })();
  let first = true;
  const raw = (text: string) => writer.write(encoder.encode(text));
  const write = async (key: string, value: unknown) => {
    await raw(`${first ? "" : ","}${JSON.stringify(key)}:${JSON.stringify(value)}`);
    first = false;
  };
  await raw("{");
  await produce(write);
  await raw("}");
  await writer.close();
  await pumped;
  return new Blob(parts, { type: "application/gzip" });
}

/**
 * **النسخة كاملة ولا ناقصة؟ — من غير ما نعمل نسخة** (٢٢ ديسمبر ٢٠٢٦، طلب مينا: «يعرف بنفسه من غير ما
 * يسأل»). الدالة بتقرا الجداول واحدة واحدة زي البناء بالظبط، بس **من غير تحويل ولا ضغط ولا كتابة
 * ملف** — يعني تكلفتها قراءة بس، والشاشة تقدر تقول الحقيقة في سطر.
 *
 * `missing` = جداول المفروض تكون على الموبايل ومش موجودة (ودي اللي بتخلي `_meta.complete` false).
 * `serverOnly` = جداول مالهاش وجود على الموبايل أصلًا (زي `companies`) — ما بتخليش النسخة ناقصة.
 */
export async function deviceBackupCoverage(): Promise<{ missing: string[]; serverOnly: string[] }> {
  const tables = [...TABLES, ...EXTRA_TABLES, ...REFERENCE_TABLES, ...LOCAL_KEY_TABLES];
  const missing: string[] = [];
  const serverOnly: string[] = [];
  for (const t of tables) {
    const rows = await deviceRows(t).catch(() => undefined);
    if (rows) continue;
    if (DEVICE_COPIES[t] || t === "invoice_items") missing.push(t);
    else serverOnly.push(t);
  }
  /**
   * **الإعدادات بمفتاح المستخدم** (٢٥ ديسمبر ٢٠٢٦، vc287): `readOfflineEntry` من غير معرّف مستخدم
   * بتقرا نطاق تاني (فاضي)، فـ`app_settings` كانت تطلع «ناقصة» في كل نسخة والملف يقول
   * `complete: false` رغم إن الإعدادات على الجهاز.
   */
  const saved = await readSettingsRows();
  const settingsRows = Array.isArray(saved) ? saved : saved ? [saved] : [];
  if (settingsRows.length === 0) missing.push("app_settings");
  return { missing, serverOnly };
}

export async function deviceBackupFile(
  onProgress?: (p: BackupProgress) => void,
  itemsExpected = 0,
): Promise<BackupResult> {
  const tables = [...TABLES, ...EXTRA_TABLES, ...REFERENCE_TABLES, ...LOCAL_KEY_TABLES];
  const total = tables.length;
  // Two different gaps, said differently: a table the app mirrors and the phone has not downloaded
  // yet (the copy is short today and can be whole tomorrow), and a table that never lives on the
  // phone at all (companies, memberships, the activity log) — only the server copy carries those.
  const missing: string[] = [];
  const unavailable: string[] = [];
  /**
   * **الوضع المحلي بيتحدد قبل كتابة الملف** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): الفلاج كان بيتقرا بعد ما `_meta`
   * اتكتبت، فالميتا كانت بتحمل قايمة «ناقص» بجداول سيرفر مش موجودة أصلًا، والملف يقول `complete:false`
   * والشاشة تقول «بتشمل كل بيانات الجهاز». التناقض ده أخطر من النقص نفسه.
   */
  const localOnly = isLocalOnly();
  /**
   * **كل بنود الفواتير قبل ما الملف يتبني** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): الميرور على الجهاز فيه بنود
   * الفواتير اللي اتفتحت بس. لو فيه شبكة، بنكمّل الباقي من السيرفر صفحة ورا صفحة **قبل** البناء؛
   * لو مفيش، الملف بيطلع بالناقص والميتا بتقول كده بالرقم — مش بتدّعي الكمال.
   */
  /**
   * **عدد البنود المتوقع** بييجي من الشاشة بعد ما تعبّي الميرور (`fillInvoiceItemsMirror`). الدالة
   * دي ما بتلمسش السيرفر بنفسها: عقدها إنها بتاخد النسخة من الجهاز، ولو الشاشة ما نزّلتش البنود
   * الملف بيطلع بالناقص والميتا بتقول كده بالرقم.
   */
  let done = 0;
  let linesRows = 0;
  let paymentsRows = 0;
  /**
   * **`paymentsExpected` في نطاق الدالة الخارجي** (٢٨ ديسمبر ٢٠٢٦، تصدير فاشل على `2ba7372a`:
   * `ReferenceError: paymentsExpected is not defined` في `assets/backup-*.js`).
   *
   * كنت حاططه جوه الـcallback اللي بيكتب `_meta` (`streamBackupFile(async (write) => …)`) وهو
   * مستخدم **بره** في حساب `complete` — فالمصغّر سمّى اللي جوه وأسقط اللي بره، والتصدير رجع يقع.
   * **الحساب دلوقتي قبل الـcallback خالص**، فالنطاقين بيشوفوه. الدرس: `transpileModule` ما بيكشفش
   * الأسماء الغلط — الفحص الصح `ts.createProgram` بالأنواع.
   */
  let paymentsExpected = 0;
  let paymentsExpectedSource = "none";
  try {
    const uid = (await lastUserId()) ?? "";
    if (uid) paymentsExpected = Number(localStorage.getItem(`db-payments-count:v1:${uid}`)) || 0;
    if (paymentsExpected > 0) paymentsExpectedSource = "db-count";
  } catch {
    paymentsExpected = 0;
  }
  /**
   * **العدّاد ما يبقاش صفر على جهاز نضيف** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: `payments_expected: 0`
   * ⇒ `payments_complete: true` من غير أي فحص). لو علامة القاعدة مش موجودة، بنعدّ اللي في المخزن
   * نفسه — رقم حقيقي بمصدره، مش صفر بلا معنى.
   */
  if (paymentsExpected === 0) {
    const stored = await readOfflineEntry<unknown[]>("payments").catch(() => undefined);
    if (Array.isArray(stored) && stored.length > 0) {
      paymentsExpected = stored.length;
      paymentsExpectedSource = "device";
    }
  }
  /**
   * **البنود: المتوقع = اللي في المخزن، مش اللي اتكتب** (٢٨ ديسمبر ٢٠٢٦): الملف طلع بـ٤٥٠ سطر
   * والمخزن فيه ٥٥٠ — الفرق ١٠٠ سطر لفاتورة محذوفة، والملف قال `complete: true`. العدد اللي
   * بيثبت الكمال هو اللي في المخزن، واللي في الملف بيتقال جنبه.
   */
  let linesStored = linesRows;
  {
    const storedLines = await readOfflineEntry<unknown[]>("invoice_items").catch(() => undefined);
    if (Array.isArray(storedLines) && storedLines.length > linesStored) linesStored = storedLines.length;
  }
  let pendingUnread = false;
  const rowCounts: Record<string, number> = {};
  const blob = await streamBackupFile(async (write) => {
    for (const t of tables) {
      onProgress?.({ table: t, rows: 0, tablesDone: done, tablesTotal: total });
      let rows: unknown[] | undefined;
      let count = 0;
      try {
        rows = await deviceRows(t);
        count = rows?.length ?? 0;
      } catch {
        // جدول ما اتقراش: الملف بيمشي والناقص بيتقال بالاسم، مش يوقف النسخة كلها.
        rows = undefined;
      }
      if (rows) {
        await write(t, rows);
        rowCounts[t] = count;
        if (t === "invoice_items") linesRows = count;
        if (t === "payments") paymentsRows = count;
      } else if (DEVICE_COPIES[t] || t === "invoice_items") {
        /**
         * **الجدول الفاضي بيتكتب فاضي** (٢٧ ديسمبر ٢٠٢٦): نفس قاعدة `buildDeviceBackup` — الغياب
         * بيتقرا «ناقص»، والقايمة الفاضية بتقرا «اتقرا ومالوش صفوف».
         */
        await write(t, []);
        rowCounts[t] = 0;
        /**
         * **الجدول الفاضي مش «ناقص»** (٢٤ ديسمبر ٢٠٢٦): على جهاز نضيف معظم الجداول مالهاش صفوف،
         * وكانت كلها بتتسجل `missing` فالنسخة تقول «ناقصة» للأبد ومينا يبطّل يثق فيها. الناقص =
         * جدول **عليه صفوف على الجهاز** ومش في الملف.
         */
        const onDevice = await readOfflineEntry<unknown>(DEVICE_COPIES[t] ?? t, (await lastUserId()) ?? undefined).catch(() => undefined);
        const count = Array.isArray(onDevice) ? onDevice.length : onDevice ? 1 : 0;
        if (count > 0) missing.push(t);
      }
      else unavailable.push(t);
      // **الجلسة بتتشال قبل اللي بعده**: ده اللي بيخلي القاعدة كلها ما تبقاش في الرام في لحظة.
      rows = undefined;
      done += 1;
      onProgress?.({ table: t, rows: count, tablesDone: done, tablesTotal: total });
    }
    const saved = await readSettingsRows();
    const settingsRows = Array.isArray(saved) ? saved : saved ? [saved] : [];
    if (settingsRows.length) await write("app_settings", settingsRows.map((r) => withoutSecrets(r as Record<string, unknown>)));
    else missing.push("app_settings");
    // المستندات اللي لسه ما اترفعتش: في صندوق صغير، واللي فيه بس هو اللي بيتكتب.
    const pendingBox: Record<string, unknown> = {};
    pendingUnread = await attachPending(pendingBox);
    if (pendingBox["_pending"]) await write("_pending", pendingBox["_pending"]);
    // Where the lines in this file came from and how old they are: this copy is taken off the phone
    // alone, so the source is the phone's mirror and the date is when that mirror was last written -
    // not when the file was made. Anyone holding the file can tell how fresh the paper is.
    const linesMirror = await readLinesMirror().catch(() => undefined);
    await write("_meta", {
      exported_at: new Date().toISOString(),
      version: 4,
      skipped: [],
      device: [],
      missing,
      unavailable,
      // **اللي مش على الموبايل خالص، مكتوب بالاسم في الملف.** `complete` بتسأل عن `missing` بس
      // (اللي كان المفروض ينزل ومش نازل) — وده مقصود: جداول زي `companies` و`company_members`
      // مالهاش وجود على الموبايل أصلًا، فلو دخلوا في `complete` كل نسخة جهاز تبقى «ناقصة» والنسخة
      // اليومية توقف. اللي بيقرا الملف يشوف القايمة دي ويعرف إنها على السيرفر بس.
      server_only: unavailable,
      // أي شركة: نسخة الجهاز بتتاخد من الشركة النشطة، والاسترجاع بيرجع في النشطة وقت الاسترجاع.
      company_id: activeCompanyId(),
      /**
       * **`complete` من الملف نفسه** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤، مينا: «الوعد الكداب بقى أخطر»). قبل كده
       * كان `localOnly ? true` — يعني في الوضع المحلي الملف كان يقول «كاملة» حتى لو جداول مخازن
       * أو بنود غايبة. دلوقتي: كاملة = مفيش جدول مطلوب غايب، ومفيش مستندات مش مقروءة، والبنود
       * اللي في الملف = اللي على السيرفر (لما نكون عارفين الرقم).
       */
      complete:
        missing.length === 0 &&
        !pendingUnread &&
        linesRows >= (itemsExpected > 0 ? itemsExpected : linesStored) &&
        (paymentsExpected === 0 || paymentsRows >= paymentsExpected),
      // عدد صفوف كل جدول جوه الملف: اللي يفتح النسخة يشوفه بعينه.
      rows_per_table: rowCounts,
      // البنود: كام متوقع وكام اللي في الملف — الفرق هو اللي يخلي النسخة «ناقصة».
      /**
       * **`items_expected` ما يبقاش `null`** (٢٤ ديسمبر ٢٠٢٦): الرقم ده اللي بيقول للمستخدم «الملف
       * فيه كام من كام». لما عدد السيرفر مش معروف، بنكتب اللي على الجهاز ونقول مصدره في
       * `items_expected_source` — رقم صادق بمصدره أحسن من `null` بلا معنى.
       */
      items_expected: itemsExpected || linesStored,
      items_in_store: linesStored,
      items_expected_source: itemsExpected ? "server" : "device",
      /**
       * **التوقع من الجهاز مش إثبات كمال** (٢٨ ديسمبر ٢٠٢٦): لما عدد السيرفر مش معروف، الرقم ده هو
       * اللي على الجهاز نفسه — فجهاز ناقص يقول «٤٥٠ من ٤٥٠». العلامة دي بتقول للقارئ إن الرقم
       * متوقع من الجهاز **وغير متحقق**، مش وعد بكمال الملف.
       */
      items_expected_verified: itemsExpected > 0,
      items_in_file: linesRows,
      // السندات: كام متوقع (من عدّاد القاعدة) وكام اللي في الملف.
      payments_expected: paymentsExpected,
      payments_expected_source: paymentsExpectedSource,
      payments_in_file: paymentsRows,
      payments_complete: paymentsExpected === 0 || paymentsRows >= paymentsExpected,
      // علامة صريحة في الملف نفسه: أي حد يفتحه يعرف إن المستندات اللي لسه ما اتبعتتش مش جواه.
      ...(pendingUnread ? { pending_unread: true } : {}),
      source: "device",
      lines: {
        source: linesRows ? "device" : "none",
        at: linesMirror?.savedAt ? new Date(linesMirror.savedAt).toISOString() : null,
        rows: linesRows,
      },
    });
  });
  /**
   * **في الوضع المحلي الجهاز هو المصدر** (٢٣ ديسمبر ٢٠٢٦، ٢٩٨): البرنامج محلي بالكامل — مفيش سيرفر
   * يكمّل منه الجداول، فشرط «كل جداول السيرفر نازلة» عمره ما هيتحقق، والنسخة كانت بتترفض تمامًا
   * وصفر نسخ احتياطية على جهاز فيه شغل عمره شهور. النسخة المحلية كاملة لما تتاخد من الجهاز.
   */
  /**
   * **«كاملة» بالسندات كمان** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: ملف `complete: true` وفيه ٩ سندات
   * والسندات كانت ٣,٩٢٣). العدّاد الحقيقي المتاح على الجهاز هو اللي القاعدة سجّلته لآخر كتابة كاملة
   * (`db-payments-count:v1:<uid>`). لو الملف فيه أقل منه، الملف **ناقص**، وما يقولش «كاملة».
   */
  const paymentsWhole = paymentsExpected === 0 || paymentsRows >= paymentsExpected;
  const complete =
    missing.length === 0 &&
    !pendingUnread &&
    linesRows >= (itemsExpected > 0 ? itemsExpected : linesStored) &&
    paymentsWhole;
  const file = new File([blob as unknown as BlobPart], backupName(new Date(), !complete), {
    type: "application/gzip",
  });
  return { file, skipped: [], device: [], missing, pendingUnread, complete };
}

/** Reads a backup the user picked from the phone, compressed or plain. */
export async function readBackupFile(file: File): Promise<object> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const gzipped = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = gzipped ? await gunzip(bytes) : new TextDecoder().decode(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(t("الملف مش نسخة احتياطية صالحة"));
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(t("الملف مش نسخة احتياطية صالحة"));
  return parsed as object;
}

/* ---------- copies on the device ---------- */

const DB_NAME = "almandoub-backups";
const STORE = "snapshots";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("cannot open storage"));
  });
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        /**
         * **المعاملة اللي بتتقفل قبل ما تتكتب مش «نجحت»** (٢٢ ديسمبر ٢٠٢٦): كان الحل على
         * `req.onsuccess` بس، فمعاملة بتفشل (مساحة/إحباط) كانت بترجّع نتيجة نجاح. النسخة الاحتياطية
         * تتقال «اتحفظت» وهي مش موجودة، والحساب يتمسح بعدها. دلوقتي الفشل بيرفض.
         */
        /**
         * **الوعد بيحل على `oncomplete` مش على نجاح الطلب** (٢٢ ديسمبر ٢٠٢٦): الطلب بينجح قبل ما
         * المعاملة تتعهد، فمعاملة بتتقفل بعد كده كانت بترجّع «نجحت». النسخة تتقال محفوظة وهي مش
         * على القرص، وبعدها محو الحساب يمسح اللي مالوش نسخة.
         */
        let result: T;
        let failed: Error | null = null;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(req.error ?? new Error("storage error"));
        t.onabort = () => {
          failed = (t.error as Error | null) ?? new Error("storage transaction aborted");
          reject(failed);
        };
        t.onerror = () => {
          failed = (t.error as Error | null) ?? new Error("storage transaction failed");
          reject(failed);
        };
        t.oncomplete = () => {
          db.close();
          resolve(result);
        };
      }),
  );
}

interface StoredSnapshot { id: string; name: string; createdTime: string; size: number; blob: Blob }

export async function listLocalBackups(): Promise<BackupCopy[]> {
  const all = await tx<StoredSnapshot[]>("readonly", (s) => s.getAll() as IDBRequest<StoredSnapshot[]>);
  return all
    .map((r) => ({ id: r.id, name: r.name, createdTime: r.createdTime, size: r.size, where: "phone" as const }))
    .sort((a, b) => b.createdTime.localeCompare(a.createdTime));
}

/** Saves the file on the device and keeps only the newest copies. */
export async function saveLocalBackup(file: File): Promise<BackupCopy> {
  const now = new Date().toISOString();
  const row: StoredSnapshot = { id: file.name, name: file.name, createdTime: now, size: file.size, blob: file };
  await tx("readwrite", (s) => s.put(row));
  // **التحقق قبل ما نقول «اتحفظت»**: القراءة بعد الكتابة هي الدليل الوحيد إن النسخة موجودة فعلًا.
  const back = await tx<StoredSnapshot | undefined>("readonly", (s) => s.get(row.id) as IDBRequest<StoredSnapshot | undefined>);
  if (!back || Number(back.size) !== Number(row.size)) {
    throw new Error("the backup is not on the device after saving");
  }
  const all = await listLocalBackups();
  for (const old of all.slice(KEEP_LOCAL)) {
    await tx("readwrite", (s) => s.delete(old.id));
  }
  return { id: row.id, name: row.name, createdTime: now, size: file.size, where: "phone" };
}

export async function readLocalBackup(id: string): Promise<File> {
  const row = await tx<StoredSnapshot | undefined>("readonly", (s) => s.get(id) as IDBRequest<StoredSnapshot | undefined>);
  if (!row) throw new Error(t("النسخة مش موجودة على الحساب"));
  return new File([row.blob], row.name, { type: "application/gzip" });
}

/* ---------- copies made before this change, still on the account ---------- */

export async function listCloudBackups(): Promise<BackupCopy[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase.storage.from(BUCKET).list(userId, { limit: 200, sortBy: { column: "name", order: "desc" } });
  if (error) throw new Error(error.message);
  const own: BackupCopy[] = (data ?? [])
    .filter((f) => f.name.startsWith("sales-backup-"))
    .map((f) => ({
      id: f.name,
      name: f.name,
      createdTime: f.created_at ?? f.updated_at ?? new Date(0).toISOString(),
      size: Number((f.metadata as { size?: number } | null)?.size ?? 0),
      where: "account" as const,
    }));
  // Copies made before backups moved to the bucket are still in the shared Drive. Only the hosted
  // site can reach it; where it cannot (the Android app), this simply adds nothing.
  let legacy: BackupCopy[] = [];
  try {
    const res = await listLegacyBackups();
    if (Array.isArray(res)) legacy = res.map((f) => ({ ...f, where: "account" as const }));
  } catch {
    legacy = [];
  }
  return [...own, ...legacy].sort((a, b) => b.createdTime.localeCompare(a.createdTime));
}

const FILE_ID = /^(drive:[\w-]{5,200}|sales-backup-[\w.-]{5,120}\.json\.gz)$/;

export async function readCloudBackup(fileId: string): Promise<object> {
  if (!FILE_ID.test(fileId)) throw new Error("Invalid backup id");
  if (fileId.startsWith("drive:")) return JSON.parse(await loadLegacyBackup({ data: { fileId } })) as object;
  const userId = await currentUserId();
  // Only a file in this user's own folder can be read (the path is built here, and the storage rules check it too).
  const { data, error } = await supabase.storage.from(BUCKET).download(`${userId}/${fileId}`);
  if (error || !data) throw new Error(error?.message ?? t("النسخة مش موجودة على الحساب"));
  const parsed = JSON.parse(await gunzip(new Uint8Array(await data.arrayBuffer()))) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(t("الملف مش نسخة احتياطية صالحة"));
  return parsed as object;
}

/* ---------- restore ---------- */

type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }> };

/** Step one of a restore: what the backup holds against what is there now. Changes nothing. */
export interface RestorePreview {
  incoming: Record<string, number>;
  current: Record<string, number>;
  /** Rows that will be skipped because they are already on the account, per table. */
  conflicts?: Record<string, number>;
}

/**
 * A restore needs the account's company to exist and him to be its owner. A brand-new account (or
 * one that just came in through the instant entry) may not have had it made yet, and the database
 * then refuses with a sentence nobody can act on. Making it first is harmless: it returns the
 * existing one when there is one.
 */
async function ensureCompanyForRestore(): Promise<void> {
  try {
    await (supabase as unknown as RpcClient).rpc("ensure_my_company", {});
  } catch {
    /* the restore itself will say what is wrong */
  }
}

/**
 * The reason a restore or its preview failed, in words he can act on. The database's own sentence
 * is kept at the end for anyone who has to look into it, never replaced by a generic line.
 */
export function restoreFailureReason(e: unknown): string {
  const raw = String((e as { message?: string } | null)?.message ?? e ?? "").trim();
  // جملة كتبها البرنامج بنفسه بالعربي هي المطلوبة؛ ما تتلفش بـ«سبب غير معروف».
  if (/[\u0600-\u06FF]/.test(raw)) return raw;
  const m = raw.toLowerCase();
  let why: string;
  if (/foreign backup restored nothing/.test(m)) why = t("النسخة دي لحساب تاني — ومعرفتش أرجّع صفوفها. جرّبها على الحساب اللي طلّعتها منه.");
  else if (/restore wrote nothing/.test(m)) why = t("مفيش حاجة اتكتبت في الحساب — البيانات اللي في الملف مسجلة بالفعل على حساب تاني بنفس المعرّفات، أو الحساب مش بيقبل الكتابة. مفيش حاجة اتغيرت.");
  else if (/invalid backup file|invalid backup|unexpected token|json/.test(m)) why = t("الملف مش نسخة احتياطية صالحة");
  else if (/not authenticated|not signed in|jwt/.test(m)) why = t("لازم تسجل دخول الأول");
  else if (/only the owner or a manager/.test(m)) why = t("الاسترجاع للمالك أو المدير بس، والحساب ده مش كده");
  else if (/duplicate key|unique/.test(m)) why = t("في اسم مكرر في النسخة أو على الحساب");
  else if (/timeout|statement|canceling|timed out/.test(m)) why = t("النسخة كبيرة والسيرفر اتأخر");
  // نفس القاعدة: «فشل الطلب» مش دليل إن النت مقطوع. متصل ⇒ السيرفر ما ردّش.
  else if (NETWORK_WORDS.test(m) || /abort/.test(m)) {
    why = isOnline() ? t("السيرفر ما ردّش — الشبكة موجودة والطلب فشل") : t("مفيش اتصال بالنت");
  }
  else if (/could not find the function|schema cache|does not exist|42883|pgrst202/.test(m)) why = t("الاسترجاع مش متجهز على قاعدة البيانات لسه");
  else why = t("سبب غير معروف");
  // A message this app wrote itself is already the sentence he needs; it must not be wrapped in
  // «سبب غير معروف».
  if (raw.startsWith("الملف ناقص معرّفات")) return raw;
  /**
   * **«سبب غير معروف: unexpected token < in JSON»** (٢٣ ديسمبر ٢٠٢٦): الذيل الخام كان بيتلزق في
   * آخر الجملة العربية، فالمستخدم بيقرا نص مطوّرين إنجليزي على شاشة عربية. السبب الخام مكانه
   * الكونسول؛ الشاشة بتقول «سبب غير معروف» وبس.
   */
  if (why === t("سبب غير معروف")) console.warn("[restore]", raw.slice(0, 300));
  return why;
}

const MERGE_TABLES = ["products", "customers", "suppliers"] as const;

const nameKey = (v: unknown): string => String(v ?? "").trim().toLowerCase();

/** The names already on the account, per table; a table that cannot be read just adds nothing. */
async function existingNames(table: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table as never).select("id,name").order("id").range(from, from + 999);
      if (error) return out;
      for (const r of (data ?? []) as Array<{ id: string; name: string | null }>) {
        const k = nameKey(r.name);
        if (k && !out.has(k)) out.set(k, r.id);
      }
      if ((data ?? []).length < 1000) break;
    }
  } catch {
    /* nothing to merge against */
  }
  return out;
}

/**
 * The database keeps one product, customer or supplier per name (ignoring case and spaces). A
 * second row with the same name, inside the file or against what is already there, used to make the
 * whole restore fail. Such a row is folded into the one that has the name, and every invoice, line,
 * payment or visit that pointed at it is pointed at that one instead, so no figure is lost or moved.
 */
export function mergeDuplicateNames(
  parsed: Record<string, unknown>,
  existing: Record<string, Map<string, string>>,
): { data: Record<string, unknown>; merged: Record<string, number> } {
  const data: Record<string, unknown> = { ...parsed };
  const remap = new Map<string, string>();
  const merged: Record<string, number> = {};
  for (const table of MERGE_TABLES) {
    const rows = parsed[table];
    if (!Array.isArray(rows)) continue;
    const seen = new Map(existing[table] ?? []);
    const existingIds = new Set(seen.values());
    const kept: unknown[] = [];
    for (const row of rows as Array<Record<string, unknown>>) {
      const k = nameKey(row?.["name"]);
      const rid = row?.["id"];
      const id = typeof rid === "string" ? rid : null;
      if (!k || (id && existingIds.has(id))) {
        kept.push(row);
        continue;
      }
      const owner = seen.get(k);
      if (owner && owner !== id) {
        if (id) remap.set(id, owner);
        merged[table] = (merged[table] ?? 0) + 1;
        continue;
      }
      if (id) seen.set(k, id);
      kept.push(row);
    }
    data[table] = kept;
  }
  if (remap.size > 0) {
    const point = (table: string, col: string) => {
      const rows = data[table];
      if (!Array.isArray(rows)) return;
      data[table] = rows.map((row) => {
        const v = (row as Record<string, unknown>)?.[col];
        return typeof v === "string" && remap.has(v) ? { ...(row as object), [col]: remap.get(v) } : row;
      });
    };
    // كل جدول بيشاور على طرف أو صنف لازم يتبدّل معاه. اللي كان ناقص هنا (شيكات، عروض سعر،
    // طلبات، نواقص، مخزون، عروض) كان بيسيب الصف مشاور على id اتشال — والشيك عنده مفتاح أجنبي،
    // فالصف بيرفض والحفظ بيرمي **كل** الشيكات مرة واحدة، مش الصف الغلط بس.
    point("invoices", "party_id");
    point("payments", "party_id");
    point("customer_visits", "customer_id");
    point("cheques", "customer_id");
    point("quotations", "party_id");
    point("orders", "customer_id");
    point("wanted_items", "customer_id");
    point("wanted_items", "product_id");
    point("promotions", "product_id");
    point("stock_transfers", "product_id");
    point("product_stock", "product_id");
    point("invoice_items", "product_id");
    point("price_list_prices", "product_id");
    point("product_stock", "product_id");
  }
  return { data, merged };
}

/* ---------- اللي هو على الحساب بالفعل ---------- */

/**
 * **السند مالوش رقم.** الفاتورة بتتصادم برقمها، فالسند اللي بيترجع تاني بيتخطى. السند مالوش رقم،
 * فهويته هي اللي فيه: الطرف والمبلغ والاتجاه والطريقة وربطه بفاتورته واليوم والملاحظات.
 */
export function paymentKey(row: Record<string, unknown>): string {
  const money = (v: unknown) => (Number.isFinite(Number(v)) ? (Math.round(Number(v) * 100) / 100).toFixed(2) : "");
  const text = (v: unknown) => String(v ?? "").trim();
  const day = (v: unknown) => {
    const t = Date.parse(String(v ?? ""));
    return Number.isFinite(t) ? String(t) : text(v);
  };
  return [
    text(row["party_type"]),
    text(row["party_id"]),
    money(row["amount"]),
    text(row["direction"] ?? "in"),
    text(row["method"]),
    text(row["reference"]),
    text(row["invoice_id"]),
    day(row["created_at"]),
    text(row["notes"]),
  ].join("|");
}

/** أرقام الفواتير دي موجودة على الحساب؟ `null` يعني السؤال نفسه ما اتنفذش. */
async function invoiceNumbersOnAccount(numbers: string[]): Promise<Set<string> | null> {
  const found = new Set<string>();
  if (numbers.length === 0) return found;
  try {
    for (let i = 0; i < numbers.length; i += 100) {
      const { data, error } = await supabase
        .from("invoices" as never)
        .select("number")
        .in("number", numbers.slice(i, i + 100));
      if (error) return null;
      for (const r of (data ?? []) as Array<{ number?: unknown }>) {
        const n = String(r?.number ?? "").trim();
        if (n) found.add(n);
      }
    }
  } catch {
    return null;
  }
  return found;
}

const PAYMENT_KEY_COLUMNS = "id,party_type,party_id,amount,direction,method,reference,invoice_id,notes,created_at";

/** سندات الحساب لنفس الأطراف، بعددها (سندين متطابقين = ٢). `null` يعني ما قدرناش نسأل. */
async function paymentsOnAccount(partyIds: string[]): Promise<Map<string, number> | null> {
  const out = new Map<string, number>();
  if (partyIds.length === 0) return out;
  try {
    for (let i = 0; i < partyIds.length; i += 100) {
      const chunk = partyIds.slice(i, i + 100);
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("payments" as never)
          .select(PAYMENT_KEY_COLUMNS)
          .in("party_id", chunk)
          .order("id")
          .range(from, from + 999);
        if (error) return null;
        for (const r of (data ?? []) as Record<string, unknown>[]) {
          const k = paymentKey(r);
          out.set(k, (out.get(k) ?? 0) + 1);
        }
        if ((data ?? []).length < 1000) break;
      }
    }
  } catch {
    return null;
  }
  return out;
}

/**
 * السندات اللي الحساب شايلها بالفعل — بالـ**id** مش بالمبلغ والتاريخ.
 *
 * المطابقة القديمة كانت «نفس الطرف ونفس المبلغ ونفس اليوم»: سندين صح في نفس اليوم بنفس المبلغ
 * (دفعتين ٥٠٠ من نفس العميل) واحد منهم كان بيتشال من النسخة غلط، وسند اتغيّر تاريخه كان بيتكتب
 * تاني. الـid هو اللي بيقول إن ده نفس السند بالظبط (٢٠ ديسمبر ٢٠٢٦).
 */
async function paymentIdsOnAccount(ids: string[]): Promise<Set<string> | null> {
  const out = new Set<string>();
  if (ids.length === 0) return out;
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data, error } = await supabase.from("payments" as never).select("id").in("id", chunk);
      if (error) return null;
      for (const r of (data ?? []) as Record<string, unknown>[]) out.add(String(r["id"] ?? ""));
    }
  } catch {
    return null;
  }
  return out;
}

/**
 * تنقية سندات النسخة قبل الكتابة — دالة نقية، عشان القاعدة دي تتقرا وتتختبر لوحدها.
 *
 * الترتيب: نفس الـid على الحساب ⇒ الفاتورة بتاعته اتخطت ⇒ مطابق لسند موجود (بالعدد).
 */
export function dropVouchers(
  rows: Record<string, unknown>[],
  opts: {
    existingIds: Set<string>;
    skippedInvoiceIds: Set<string>;
    wholeLedgerThere: boolean;
    left: Map<string, number> | null;
  },
): { kept: Record<string, unknown>[]; dropped: number } {
  const kept: Record<string, unknown>[] = [];
  let dropped = 0;
  for (const row of rows) {
    if (opts.existingIds.has(String(row?.["id"] ?? ""))) {
      dropped += 1;
      continue;
    }
    const invoiceId = String(row?.["invoice_id"] ?? "");
    if (opts.wholeLedgerThere || (invoiceId !== "" && opts.skippedInvoiceIds.has(invoiceId))) {
      dropped += 1;
      continue;
    }
    const key = paymentKey(row);
    const same = opts.left?.get(key) ?? 0;
    if (same > 0) {
      opts.left!.set(key, same - 1);
      dropped += 1;
      continue;
    }
    kept.push(row);
  }
  return { kept, dropped };
}

export interface AlreadyThere {
  data: Record<string, unknown>;
  /** سندات في الملف الحساب شايلها بالفعل — ما تتكتبش تاني. */
  dropped: number;
  /** فواتير الملف اللي رقمها على الحساب بالفعل. */
  invoicesByNumber: number;
}

/**
 * **الاسترجاع فوق داتا موجودة كان بيضاعف السندات** (٤ → ٨ سندات، −٥٠٠ → −١٧٠٠): الفاتورة
 * بتتصادم برقمها فبتتخطى، والسند مالوش رقم فبيتكتب تاني فوق اللي موجود. الدالة دي بتشيل من الملف
 * كل سند الحساب شايله بالفعل، قبل أي كتابة:
 *
 * 1. لو كل فواتير الملف رقمها على الحساب، الدفتر كله موجود → سنداته ما تتكتبش تاني.
 * 2. سند مربوط بفاتورة اتخطت برقمها → ما يتكتبش لوحده، وإلا يبقى فيه تحصيل من غير فاتورة.
 * 3. سند مطابق لسند على الحساب (نفس الطرف والمبلغ واليوم) → يتخطى بعدد مراته.
 *
 * `null` يعني السؤال ما اتنفذش (قراءة فشلت) — وساعتها بنسيب الملف زي ما هو بدل ما نشيل صف
 * مش متأكدين منه.
 */
export async function dropAlreadyThere(data: Record<string, unknown>): Promise<AlreadyThere | null> {
  const rows = Array.isArray(data["payments"]) ? (data["payments"] as Record<string, unknown>[]) : [];
  const invoices = Array.isArray(data["invoices"]) ? (data["invoices"] as Record<string, unknown>[]) : [];
  if (rows.length === 0) return { data, dropped: 0, invoicesByNumber: 0 };
  const numbers = [...new Set(invoices.map((i) => String(i?.["number"] ?? "").trim()).filter(Boolean))];
  const onAccount = await invoiceNumbersOnAccount(numbers);
  if (!onAccount) return null;
  const invoicesByNumber = numbers.filter((n) => onAccount.has(n)).length;
  const wholeLedgerThere = numbers.length > 0 && invoicesByNumber === numbers.length;
  const skippedInvoiceIds = new Set(
    invoices.filter((i) => onAccount.has(String(i?.["number"] ?? "").trim())).map((i) => String(i?.["id"] ?? "")),
  );
  let left: Map<string, number> | null = null;
  if (!wholeLedgerThere) {
    const partyIds = [...new Set(rows.map((p) => String(p?.["party_id"] ?? "")).filter(Boolean))];
    left = await paymentsOnAccount(partyIds);
    if (!left) return null;
  }
  // **بالـid الأول**: نفس السند بعينه موجود على الحساب ⇒ ما يتكتبش تاني، حتى لو تاريخه اتغيّر
  // أو مبلغه اتظبط. القراءة لو فشلت (`null`) بنسيب الملف زي ما هو بدل ما نخمّن.
  const ids = [...new Set(rows.map((r) => String(r?.["id"] ?? "")).filter(Boolean))];
  const existingIds = await paymentIdsOnAccount(ids);
  if (existingIds === null) return null;
  const { kept, dropped } = dropVouchers(rows, { existingIds, skippedInvoiceIds, wholeLedgerThere, left });
  return { data: dropped > 0 ? { ...data, payments: kept } : data, dropped, invoicesByNumber };
}

export async function previewRestore(parsed: object): Promise<RestorePreview> {
  await ensureCompanyForRestore();
  // Called as a method of the client: a detached `rpc` loses its `this` and fails unsent.
  const { data: preview, error } = await (supabase as unknown as RpcClient).rpc("restore_backup_preview", { p_data: parsed });
  if (error) throw new Error(error.message ?? t("معاينة النسخة فشلت — جرّب تاني"));
  return preview as RestorePreview;
}

/**
 * The preview, or null when the server cannot answer it.
 *
 * The comparison table («عندك كذا / في النسخة كذا») is a help, not the restore. A database that
 * cannot run the preview query used to leave the screen with no way forward at all, because the
 * confirm step came after it. A refusal about who may restore, or a file that is not a backup,
 * still stops: only a server-side answer we cannot use turns into null.
 */
export async function previewCountsOrNull(parsed: object): Promise<RestorePreview | null> {
  try {
    return await previewRestore(parsed);
  } catch (e) {
    const m = String((e as { message?: string } | null)?.message ?? e ?? "").toLowerCase();
    if (/only the owner or a manager|not authenticated|not signed in|invalid backup|invalid input syntax|jwt/.test(m)) throw e;
    return null;
  }
}

/**
 * Step two: the actual restore, run only after the preview was shown and confirmed.
 * The core tables go through restore_backup, the rest through restore_extra; if the database has not
 * had the restore_extra migration yet, the core restore still counts and `extra` stays 0.
 */
export interface RestoreResult {
  restored: number;
  /**
   * **عدد الصفوف اللي اتكتبت فعليًا لكل جدول** (٢٥ ديسمبر ٢٠٢٦).
   *
   * «اتسترجع ٣٧ سجل» رقم واحد ما بيقولش لمينا ولا للمراجع إيه اللي رجع: الاسترجاع بيرجّع أعداد
   * مختلفة لكل جدول، والفرق بين «٤ سند» و«٠ سند» هو الفرق بين عيب كتابة وعيب قراءة. الرقم لكل
   * جدول بيكشف العيب من أول نظرة، من غير ما حد يفتح IndexedDB.
   */
  counts?: Record<string, number>;
  /**
   * اللي اتقرا فعلًا بعد الكتابة، بنفس دالة الشاشات. `counts` = المكتوب، `readBack` = المقروء.
   * الرقمين مختلفين = اللي بيكتب مش اللي بيقرا.
   */
  readBack?: Record<string, number>;
  extra: number;
  /** Something the restore could not do that the user must hear about (not a lost row). */
  warning?: string;
  /**
   * True when the database does not have the version that reports what it could not take, so the
   * restore ran on the old count-only function. The screen says it: a restore with no report is not
   * the same thing as a restore that had nothing to report.
   */
  reportUnavailable?: boolean;
  /** What the database refused because it was already there, per table. */
  skipped: Record<string, number>;
  /** Rows folded into the one that already had the same name, per table. */
  merged: Record<string, number>;
  /** What did not come back at all, per table. A row here is missing from the account. */
  lost: Record<string, number>;
  /** Why the database refused it, per table, in its own words. */
  lostReasons: Record<string, string>;
  /**
   * كل فواتير الملف رقمها على الحساب بالفعل: الدفتر نفسه. مفيش ترقيم جديد ولا كتابة تانية —
   * إعادة ترقيم الملف كانت بتكتب سنداته فوق اللي موجود (٤ → ٨).
   */
  alreadyThere?: boolean;
  /**
   * Tables the database could not write at all, with its own words. This is the harder half of
   * `lost`: a table here did not come back, full stop, and nothing may be called a clean restore
   * while it has an entry.
   */
  errors: Record<string, string>;
}

/**
 * **سطر الأعداد اللي بيقول إيه اللي رجع بالظبط** (٢٥ ديسمبر ٢٠٢٦): «٤ سند · ٥٧ صنف · ١٢ فاتورة».
 * رقم واحد («اتسترجع ٣٧ سجل») ما بيكشفش عيب كتابة من عيب قراءة؛ الأعداد لكل جدول بتكشفه.
 */
export function restoreCountLine(counts: Record<string, number> | undefined): string {
  const labels: Record<string, string> = {
    invoices: "فاتورة",
    payments: "سند",
    products: "صنف",
    invoice_items: "بند",
    customers: "عميل",
    suppliers: "مورد",
    expenses: "مصروف",
    orders: "طلبية",
    stock_movements: "حركة مخزون",
    quotations: "عرض سعر",
    cheques: "شيك",
    visits: "زيارة",
    warehouses: "مخزن",
    product_stock: "رصيد صنف",
  };
  return Object.entries(counts ?? {})
    .filter(([, n]) => Number(n) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 5)
    .map(([table, n]) => `${Number(n)} ${labels[table] ?? table}`)
    .join(" · ");
}

/** One table a restore could not bring back, ready to be shown as a line on the screen. */
export interface RestoreLoss {
  table: string;
  label: string;
  rows: number;
  reason: string | null;
}

/**
 * The tables a restore could not take, the biggest first. The screen says these out loud: a restore
 * that lost something must not look like a restore that worked.
 */
export function restoreLosses(result: RestoreResult): RestoreLoss[] {
  const lost = result.lost ?? {};
  const errors = result.errors ?? {};
  const tables = new Set([...Object.keys(lost), ...Object.keys(errors)]);
  return [...tables]
    .map((table) => ({
      table,
      label: backupTableLabel(table),
      rows: Number(lost[table] || 0),
      // The database's own words: the reason it gave for the rows it refused, or what it said when
      // it could not write the table at all.
      reason: (result.lostReasons?.[table] ?? errors[table] ?? "").trim() || null,
    }))
    // A table with a count of rows that did not come back, or one the database could not write at
    // all — both are missing from the account and both are said out loud.
    .filter((x) => x.rows > 0 || (errors[x.table] ?? "").trim().length > 0)
    .sort((a, b) => b.rows - a.rows || a.table.localeCompare(b.table));
}

/**
 * Whether a restore may be called clean. Only when the database said nothing failed and nothing is
 * missing: a restore with no report, or with any table it could not write, is «خلص، بس…».
 */
export function restoreIsClean(result: RestoreResult): boolean {
  return !result.reportUnavailable && restoreLosses(result).length === 0;
}

/**
 * الجملة اللي تستاهلها نتيجة الاسترجاع — قبل أي تفاصيل.
 *
 * **«مفيش تقرير» مش «فيه حاجات مارجعتش»** (٢٠ ديسمبر ٢٠٢٦): لما السيرفر يرد بعدد من غير تفاصيل
 * (ميجريشن ناقص)، أو لما الفحص اللي بعد الكتابة ما يتنفّذش، مفيش ولا صف متسجل إنه ضاع. الكلام عن
 * «حاجات مارجعتش» وانت مش عارف حاجة كذب في الاتجاه التاني، زي ما «تم» على استرجاع ناقص كذب.
 */
export type RestoreLine = "clean" | "no-report" | "lost-count" | "lost-some";

export function restoreLineFor(result: RestoreResult): RestoreLine {
  const losses = restoreLosses(result);
  if (restoreIsClean(result)) return "clean";
  if (result.reportUnavailable && losses.length === 0) return "no-report";
  const rows = losses.reduce((n, x) => n + x.rows, 0);
  // The count is only honest when every missing line has one. A table the database could not write
  // at all has no count, so the sentence says «فيه حاجات» instead of a smaller number.
  return rows > 0 && losses.every((l) => l.rows > 0) ? "lost-count" : "lost-some";
}

export interface RestoreProgress {
  done: number;
  total: number;
  /** What is being written now, for the line under the bar. */
  label: string;
}

/** One call to the database: the tables it carries, and the ones whose counts it answers for. */
interface RestoreStep {
  label: string;
  payload: Record<string, unknown>;
  owns: string[];
}

const CORE_TABLES = ["products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses"];

function sliceRows(rows: unknown, size: number): unknown[][] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const out: unknown[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * The file cut into calls that each commit on their own, in the order the tables depend on each
 * other. restore_backup_v2 already accepts any part of a file and skips what is there, so a call
 * that was done stays done, and running it all again only repeats what is missing.
 */
export function restoreSteps(data: Record<string, unknown>): RestoreStep[] {
  const steps: RestoreStep[] = [];
  const has = (k: string) => Array.isArray(data[k]) && (data[k] as unknown[]).length > 0;
  const first: Record<string, unknown> = {};
  for (const k of ["product_categories", "price_lists", "warehouses"]) if (has(k)) first[k] = data[k];
  if (Object.keys(first).length) steps.push({ label: "الأقسام والمخازن", payload: first, owns: Object.keys(first) });
  const part = (table: string, label: string, size: number, extra: string[] = []) => {
    const chunks = sliceRows(data[table], size);
    chunks.forEach((rows, i) => {
      const payload: Record<string, unknown> = { [table]: rows };
      for (const k of extra) if (has(k)) payload[k] = data[k];
      steps.push({ label: `${label} (${i + 1}/${chunks.length})`, payload, owns: [table] });
    });
  };
  part("products", "الأصناف", 1000);
  if (has("price_list_prices")) steps.push({ label: "أسعار القوايم", payload: { price_list_prices: data["price_list_prices"], price_lists: data["price_lists"] ?? [] }, owns: ["price_list_prices"] });
  part("customers", "العملاء", 1000);
  part("suppliers", "الموردين", 1000);
  // The warehouses ride along with every batch of invoices: an invoice finds its warehouse by them.
  part("invoices", "الفواتير", 500, ["warehouses"]);
  part("invoice_items", "بنود الفواتير", 1500);
  part("payments", "السندات", 1000);
  const rest: Record<string, unknown> = {};
  for (const k of ["expenses", "quotations", "customer_visits"]) if (has(k)) rest[k] = data[k];
  if (Object.keys(rest).length) steps.push({ label: "المصروفات وعروض الأسعار والزيارات", payload: rest, owns: Object.keys(rest) });
  if (Array.isArray(data["app_settings"]) && (data["app_settings"] as unknown[]).length) {
    steps.push({ label: "الإعدادات", payload: { app_settings: data["app_settings"] }, owns: ["app_settings"] });
  }
  return steps;
}

/**
 * Whether the error means «this database has not had the migration yet», the one case where the old
 * count-only function is allowed to answer. Any other error — a broken body, a missing column, a
 * refusal — must stop the restore and be shown: falling back there restores half a backup and says
 * it worked. That is exactly how a warehouse went missing with nobody told.
 */
function functionNotThere(error: { message?: string; code?: string } | null | undefined): boolean {
  const message = (error?.message ?? "").toLowerCase();
  if (error?.code === "PGRST202" || error?.code === "42883") return true;
  if (message.includes("could not find the function")) return true;
  // «function ... does not exist» is a missing migration; «column m.id does not exist» is a broken
  // function and must not be read as one.
  return message.includes("does not exist") && !message.includes("column");
}

/**
 * True when not one row of the file can be found in this account afterwards.
 *
 * The rows keep the ids they had on the account that made the file. Restoring onto another account
 * whose rows still exist in the database skips every insert on the primary key, without an error, so
 * the account ends up holding nothing while the answer says the rows were already there. Looking for
 * the file's own ids is what tells the two apart: «already there» means findable, and RLS only ever
 * shows this account's rows. `null` means the check itself could not be made, and then nothing is
 * claimed either way.
 */
async function noneOfTheFileLanded(parsed: Record<string, unknown>): Promise<boolean | null> {
  for (const t of ["invoices", "customers", "products"] as const) {
    const rows = parsed[t];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const ids = rows
      .map((r) => (r as { id?: unknown }).id)
      .filter((x): x is string => typeof x === "string" && x !== "")
      .slice(0, 100);
    if (ids.length === 0) continue;
    try {
      const { data, error } = await supabase.from(t as never).select("id").in("id", ids);
      if (error) return null;
      return (data ?? []).length === 0;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Puts a backup file into this account, in full.
 *
 * A file that came from another account still carries that account's row ids. On a new account those
 * ids clash with the old rows, which are still in the database, and every insert is skipped without an
 * error. The first attempt then writes nothing at all: the file is renumbered and tried once more, so
 * the same backup lands on a new phone instead of reporting «موجود بالفعل» over an empty program.
 */
/**
 * A file whose rows have no ids cannot be restored twice without duplicating them, so it is refused
 * once the account already holds rows in those tables. On an empty account the first restore is the
 * only one, and nothing can be duplicated, so it goes through: the rule must not shut a restore on a
 * new phone just because the file is old.
 */
async function refuseMissingIds(file: Record<string, unknown>): Promise<void> {
  const missing = rowsWithoutId(file);
  const tables = Object.keys(missing);
  if (!tables.length) return;
  const counts = await Promise.all(
    tables.map(async (table) => {
      const { count } = await supabase.from(table as never).select("id", { count: "exact", head: true });
      return { table, rows: count ?? 0 };
    }),
  );
  const used = counts.filter((c) => c.rows > 0).map((c) => c.table);
  if (!used.length) return;
  const named = used.map((t) => `${t} (${missing[t]})`).join("، ");
  throw new Error(
    `الملف ناقص معرّفات في: ${named}. الحساب فيه بيانات بالفعل، فالصفوف دي هتتكرر في كل استعادة. اطلب نسخة جديدة من البرنامج اللي عمل الملف.`,
  );
}

/**
 * الاسترجاع اللي كل صفوفه كانت على الحساب بالفعل مش فشل — بس ما ينفعش يتقال عليه «تم استرجاع
 * البيانات» من غير ما تقول إن مفيش حاجة جديدة اتكتبت.
 */
function withAlreadyThere(result: RestoreResult): RestoreResult {
  const skipped = Object.values(result.skipped ?? {}).reduce((n, x) => n + Number(x || 0), 0);
  if (result.restored > 0 || skipped === 0) return result;
  return { ...result, warning: result.warning ?? "النسخة دي موجودة على الحساب بالفعل — مفيش حاجة جديدة اتكتبت." };
}

/**
 * الفحص اللي بيقول إن الصفوف وصلت ما اتنفذش (قراءة فشلت، نت قطع، رفض).
 *
 * ده مش نجاح ومش «موجود بالفعل»: الحالة الوحيدة اللي بنقول فيها «تم» هي اللي اتأكدنا فيها.
 * الاسترجاع بيتساب زي ما هو مكتوب، والمستخدم بيتقاله إننا ما قدرناش نتأكد — والفحص بيتعمل
 * تاني لما يفتح البرنامج، أو لما يعيد المحاولة.
 */
function unconfirmed(result: RestoreResult): RestoreResult {
  const rows = result.restored > 0 ? ` (${result.restored} صف)` : "";
  return {
    ...result,
    reportUnavailable: true,
    warning: `الاسترجاع خلص${rows}، بس ما قدرناش نتأكد إن البيانات رجعت — اتأكد من النت وافتح البرنامج، ولو فيه حاجة ناقصة جرّب تاني.`,
  };
}

/**
 * الحساب اللي الملف طلّع منه، من `_meta`، أو `null` لملف قديم مالوش المفتاح.
 */
export function backupAccountId(file: Record<string, unknown>): string | null {
  const meta = file["_meta"] as { account_id?: unknown } | undefined;
  const id = typeof meta?.account_id === "string" ? meta.account_id.trim() : "";
  return id || null;
}

/**
 * ملف من **شركة** تانية لنفس الحساب.
 *
 * الرقم في الملف جاي من الشركة اللي كانت مفتوحة وقت النسخ، والاسترجاع بيكتب في الشركة المفتوحة وقت
 * الاسترجاع (`my_company_id()`). مستخدم عنده أكتر من شركة لو نقل الملف بينهم، داتا شركة تترجع جوه
 * شركة تانية — والأرقام مش هتصادم كلها، فالخلط بيمشي في صمت (٢٠ ديسمبر ٢٠٢٦).
 *
 * `null` لما مفيش تعارض: ملف قديم مالوش `company_id`، أو نفس الشركة، أو الشركة الحالية مش معروفة بعد.
 * ده تحذير مش منع: الاسترجاع على شركة جديدة (بعد حذف البيانات أو على جهاز جديد) شرعي، والشركة
 * بتاخد رقم جديد.
 */
export function foreignCompanyWarning(file: object, current: string | null): string | null {
  const meta = (file as Record<string, unknown>)["_meta"] as { company_id?: unknown } | undefined;
  const from = typeof meta?.company_id === "string" ? meta.company_id.trim() : "";
  if (!from || !current || from === current) return null;
  return "النسخة دي من شركة تانية — هتترجع في الشركة المفتوحة دلوقتي، مش في اللي اتاخدت منها.";
}

/** ملف طالع من حساب تاني: `id`sـه بتتصادم مع صفوف لسه موجودة في الحساب القديم. */
export function isForeignBackup(fileAccount: string | null, currentAccount: string | null): boolean {
  return !!fileAccount && !!currentAccount && fileAccount !== currentAccount;
}

async function currentAccountId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

/**
 * **الفحص ما اتنفذش** (قراءة السندات اللي على الحساب فشلت): الاسترجاع يقف.
 *
 * قبل كده `null` كان معناه «كمّل بالملف كامل» — يعني لو الشبكة وقعت في لحظة الفحص، السندات
 * بتتكتب تاني والاسترجاع يقول «تم». الشك معناه وقوف، والمستخدم يقرر بنفسه لو عايز يكمّل
 * (`proceedWithoutVoucherCheck`).
 */
export class VoucherCheckUnavailableError extends Error {
  constructor() {
    super("voucher check unavailable");
    this.name = "VoucherCheckUnavailableError";
  }
}


/**
 * **الاسترجاع في الوضع المحلي** (٢٣ ديسمبر ٢٠٢٦، ٣٠٣).
 *
 * الاسترجاع كان بيمشي على `restore_backup_v2` على السيرفر، والـguard بتاع الوضع المحلي بيرمي
 * `LocalOnlyNetworkError` عند أول جدول — فالنسخة ما بترجعش خالص، والتأمين الوحيد للمستخدم بيبقى صفر.
 * هنا الصفوف بتتكتب في **نفس المكان اللي الشاشات بتقرا منه** (كاش الجهاز)، من غير أي نداء شبكة.
 */
const LOCAL_RESTORE_KEYS: Array<[string, string]> = [
  ["products", "products"],
  ["product_categories", "product_categories"],
  ["customers", "customers"],
  ["suppliers", "suppliers"],
  ["invoices", "invoices"],
  ["invoice_items", "invoice_items"],
  ["payments", "payments"],
  ["expenses", "expenses"],
  ["quotations", "quotations"],
  ["customer_visits", "visits"],
  ["cheques", "cheques"],
  ["price_lists", "price_lists"],
  ["price_list_prices", "price_list_prices"],
  ["rep_advances", "advances"],
  ["promotions", "promotions"],
  ["warehouses", "warehouses"],
  ["product_stock", "product_stock"],
  ["stock_transfers", "stock_transfers"],
  ["stock_movements", "stock_movements"],
  ["orders", "orders"],
  ["notifications", "notifications"],
  ["app_settings", "settings"],
];

/**
 * **كل صف مستورد بيشيل حقول الفلترة والترتيب** (٢٥ ديسمبر ٢٠٢٦).
 *
 * القياس على vc303: بعد الاسترجاع، الـ٤ سندات في الكاش و`created_at` فيهم **MISSING** — فالفلوس
 * اترجعت والقايمة بتقول «مفيش سندات». السبب إن التكميل كان في `restoreLocally` بس، والجهاز اللي
 * بيسترجع وفيه شركة بيمشي في مسار تاني. الفلترة بقت على **الملف كله** قبل أي مسار، فما فيش مسار
 * بينجو من غير الحقول.
 */
export function fillRestoreKeys(file: Record<string, unknown>): Record<string, unknown> {
  return fillRestoreKeysInPlace(file, undefined, true);
}

/**
 * **المفاتيح بتتحط في مكانها، من غير نسخة تانية** (٢٦ ديسمبر ٢٠٢٦).
 *
 * الاسترجاع على الموبايل كان بيعمل **نسختين كاملتين** من الشجرة: `fillRestoreKeys` بترجع `map({...})`
 * لكل صف، وبعدها `withRestoreKeys` بتعمل `map({...})` تانية. على ملف ٤٣ ميجا (٥٤ ألف بند + ١١ ألف
 * فاتورة) ده يعني: نص الـJSON + الشجرة + نسختين — والموبايل بيقفل البرنامج.
 *
 * هنا الصفوف بتتعدّل **هي نفسها**، وما بيترجعش غير نفس الكائن. `copyRows` موجود للناس اللي بتقرا
 * ملف المستخدم من غير ما تلمسه (النسخة اللي بترجع نسخة زي الأول).
 */
export function fillRestoreKeysInPlace(
  file: Record<string, unknown>,
  userId?: string,
  copyRows = false,
): Record<string, unknown> {
  const meta = (file["_meta"] ?? {}) as { exportedAt?: unknown; exported_at?: unknown; createdAt?: unknown };
  const pick = [meta.exportedAt, meta.exported_at, meta.createdAt].find((v) => typeof v === "string" && v) as string | undefined;
  const exportedAt = pick && !Number.isNaN(new Date(pick).getTime()) ? pick : null;
  const out: Record<string, unknown> = copyRows ? { ...file } : file;
  for (const [table, value] of Object.entries(file)) {
    if (!Array.isArray(value)) continue;
    const rows = value as Array<Record<string, unknown> | null>;
    const next: unknown[] = copyRows ? [] : (rows as unknown[]);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || typeof row !== "object") {
        if (copyRows) next.push(row);
        continue;
      }
      const r = copyRows ? { ...row } : row;
      if (!r["created_at"]) r["created_at"] = exportedAt ?? "1970-01-01T00:00:00.000Z";
      if (!("branch_id" in r)) r["branch_id"] = null;
      if (table === "payments" && !("number" in r)) r["number"] = null;
      if (userId && !r["created_by"]) r["created_by"] = userId;
      if (copyRows) next.push(r);
    }
    if (copyRows) out[table] = next;
  }
  return out;
}

async function restoreLocally(
  file: Record<string, unknown>,
  onProgress?: (p: RestoreProgress) => void,
): Promise<RestoreResult> {
  /**
   * **نفس دالة المستخدم اللي القرّاء بيستخدموها** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307).
   *
   * الاسترجاع كان بيكتب بـ`lastUserId()`، والقرّاء (`readOfflineEntry`) بيدوّروا على
   * `storedUserId() ?? lastUser()` — **مصدرين للمستخدم نفسه**. لو الجهاز عليه جلسة محلية والـ
   * `last` لسه على حساب قديم (أو العكس)، الاسترجاع بيكتب في مخزن ومحدش بيقرا منه: القايمة «٠ سند»
   * والصفوف موجودة.
   */
  const uid = (await sessionUserId().catch(() => null)) ?? (await lastUserId());
  if (!uid) throw new Error(t("مفيش مستخدم على الجهاز — افتح البرنامج تاني"));
  /**
   * **بنود الفواتير الجوّه الفاتورة بتترجع كمان** (٢٧ ديسمبر ٢٠٢٦): الملف ممكن يكون فيه سطور جوّه
   * صف الفاتورة (`invoice_items` جوه الفاتورة) مش في جدول `invoice_items`. الاسترجاع كان بيكتب
   * الجدول بس، فالسطور دي كانت بتضيع من على الجهاز بعد أي استرجاع (مقيس: ٧٤ فاتورة عند مينا).
   * القاعدة: الاتنين بيتكتبوا، والاتحاد بالمعرّف.
   */
  {
    const invoices = Array.isArray(file["invoices"]) ? (file["invoices"] as Array<Record<string, unknown>>) : [];
    const inline = invoices.flatMap((inv) =>
      (Array.isArray(inv["invoice_items"]) ? (inv["invoice_items"] as Array<Record<string, unknown>>) : []).map((it) => ({
        ...it,
        invoice_id: (it["invoice_id"] as string | undefined) ?? (inv["id"] as string | undefined),
      })),
    );
    if (inline.length > 0) {
      const flatRows = Array.isArray(file["invoice_items"]) ? (file["invoice_items"] as Array<Record<string, unknown>>) : [];
      const union = new Map<string, Record<string, unknown>>();
      for (const row of flatRows) {
        const id = String((row as { id?: unknown }).id ?? "");
        if (id) union.set(id, row);
      }
      for (const row of inline) {
        const id = String((row as { id?: unknown }).id ?? "");
        if (id && !union.has(id)) union.set(id, row);
      }
      file["invoice_items"] = [...union.values()];
    }
  }
  const steps = LOCAL_RESTORE_KEYS.filter(([table]) => Array.isArray(file[table]) && (file[table] as unknown[]).length > 0);
  let restored = 0;
  let done = 0;
  const skipped: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const [table, key] of steps) {
    const rows = file[table] as unknown[];
    onProgress?.({ done, total: steps.length, label: table });
    // **الطابور فوق الجدول**: اللي على الجهاز دلوقتي بيكسب، والنسخة بتضيف اللي مش موجود (بالمعرّف).
    const existing = await readOfflineEntry<unknown[]>(key, uid).catch(() => undefined);
    const base = Array.isArray(existing) ? existing : [];
    /**
     * **الإعدادات مالهاش `id`، فمفتاحها ثابت** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع): الصفوف اللي بلا
     * معرّف كانت بتاخد `#n0`، `#n1`… كل استعادة، فبعد استيرادين الكاش فيه صفّين — و١٠ استعادات =
     * ١٠ صفوف، وأول واحد هو اللي بيتقرا. الجدول اللي صفه واحد (`app_settings`) مفتاحه ثابت،
     * فالاستعادة بتستبدل مش بتضيف.
     */
    const singleRow = table === "app_settings";
    const byId = new Map<string, unknown>();
    base.forEach((r, i) => byId.set(((r as { id?: string })?.id ?? `#${i}`) as string, r));
    if (singleRow) byId.clear();
    /**
     * **الصف المستورد لازم يشيل حقول الفلترة والترتيب** (٢٥ ديسمبر ٢٠٢٦): السندات في النسخة كانت
     * بتنزل بلا `created_at` ولا `branch_id`، فصفحة السندات تطلع فاضية والعدّاد يقول «٤ سند» —
     * والصفوف موجودة. الحقل الغايب بيخفي الصف في السكوت، فبنكمّله هنا من وقت تصدير النسخة نفسه
     * (أقرب وقت معروف) ومن غير ما نلمس أي قيمة موجودة.
     */
    const exportedAt = (() => {
      const meta = (file["_meta"] ?? {}) as { exportedAt?: unknown; exported_at?: unknown; createdAt?: unknown };
      const pick = [meta.exportedAt, meta.exported_at, meta.createdAt].find((v) => typeof v === "string" && v) as string | undefined;
      /**
       * **النسخ القديمة كمان** (٢٥ ديسمبر ٢٠٢٦): النسخ اللي اتعملت قبل النهاردة ممكن تكون بلا وقت
       * تصدير خالص. الصف بلا `created_at` بيختفي من أي قايمة بتترتب بالتاريخ — يعني السندات تفضل
       * ناقصة لمينا لو استرجع نسخة قديمة. فالقيمة **دايمًا موجودة**: وقت التصدير، وإلا أقدم تاريخ
       * ممكن (`1970`) — ظاهر في آخر القايمة، لكن **مش مختفي**.
       */
      const raw = pick ?? "";
      return raw && !Number.isNaN(new Date(raw).getTime()) ? raw : null;
    })();
    const withKeys = (table: string, row: unknown): unknown => {
      if (!row || typeof row !== "object") return row;
      const r = { ...(row as Record<string, unknown>) };
      if (!r["created_at"]) r["created_at"] = exportedAt ?? "1970-01-01T00:00:00.000Z";
      if (!("branch_id" in r)) r["branch_id"] = null;
      if (table === "payments" && !("number" in r)) r["number"] = null;
      /**
       * **الصف المستورد ليه مالك** (٢٥ ديسمبر ٢٠٢٦، مراجع vc313: بعد الاستعادة القايمة «٠ سند»
       * والصفوف في الكاش).
       *
       * `rowVisibleToRep` بترجّع **false** لأي صف بلا `created_by` لما الفلترة شغالة، والفلترة
       * شغالة إلا لو الدور مالك أو مدير — وعلى **جهاز نضيف** الدور لسه مش معروف، فبتفضل شغالة.
       * يعني كل صف مستورد بيتشال من كل قايمة، والصفوف موجودة.
       *
       * اللي بيسترجع هو صاحب البيانات، فالصف المستورد ليه. الصف اللي له مالك في الملف بيفضل مالكه.
       */
      if (!r["created_by"]) r["created_by"] = uid;
      return r;
    };
    for (const row of rows) {
      const id = (row as { id?: string })?.id;
      if (typeof id === "string" && id && byId.has(id)) {
        skipped[table] = (skipped[table] ?? 0) + 1;
        continue;
      }
      byId.set(typeof id === "string" && id ? id : singleRow ? "#settings" : `#n${byId.size}`, withKeys(table, row));
      restored += 1;
      counts[table] = (counts[table] ?? 0) + 1;
    }
    if (table === "app_settings") {
      /**
       * **الاسترجاع بيكتب الاسمين** (٢٦ ديسمبر ٢٠٢٦، vc386): الكتابة كانت باسم `settings` بس،
       * والشاشة بتقرا `settings:<company>` — فالإعدادات بترجع في التخزين ومش على الشاشة.
       */
      await writeOfflineEntryAnyName(uid, settingsEntryName(activeCompanyId()), {
        data: [...byId.values()],
        savedAt: Date.now(),
      } as never);
    } else {
      await writeOfflineEntryOnly(uid, key, { data: [...byId.values()], savedAt: Date.now() });
    }
    done += 1;
    onProgress?.({ done, total: steps.length, label: table });
  }
  /**
   * **بصمة الاسترجاع على الجهاز** (٢٥ ديسمبر ٢٠٢٦): المستخدم والعدد والتوقيت، في مفتاح واحد بيقراه
   * المراجع من غير ما يفتح IndexedDB. لو الأعداد هنا صح والقايمة فاضية، العيب في القراءة؛ ولو
   * الأعداد هنا صفر، العيب في الكتابة. ولو المستخدم مختلف عن اللي الشاشات بتقرا بيه، ده السبب.
   */
  /**
   * **قراءة راجعة بنفس مسار الشاشات** (٢٥ ديسمبر ٢٠٢٦): بعد الكتابة، الصفوف بتتقرا تاني بـ
   * `readOfflineEntry` — نفس الدالة اللي القوايم بتستخدمها. الفرق بين المكتوب والمقروء هو العيب
   * نفسه، وبيبان في رقم واحد بدل ما حد يفتح IndexedDB.
   */
  const readBack: Record<string, number> = {};
  for (const [table, key] of steps) {
    if (!counts[table]) continue;
    const rows = await readOfflineEntry<unknown[]>(key, uid).catch(() => undefined);
    readBack[table] = Array.isArray(rows) ? rows.length : 0;
  }
  try {
    await writeOfflineEntryOnly(uid, "restore-stamp", {
      data: { userId: uid, at: new Date().toISOString(), counts, readBack, restored },
      savedAt: Date.now(),
    });
  } catch {
    /* البصمة للتشخيص: فشلها ما يفشّلش استرجاع نجح */
  }
  return { restored, counts, readBack, extra: 0, skipped, merged: skipped, lost: {}, lostReasons: {}, errors: {} };
}

export async function restoreBackup(
  file: object,
  onProgress?: (p: RestoreProgress) => void,
  /** المستخدم دوس «كمّل على مسؤوليتي» بعد ما الفحص فشل. مفيش افتراضي غير كده. */
  opts: { proceedWithoutVoucherCheck?: boolean } = {},
): Promise<RestoreResult> {
  const result = await restoreBackupInner(file, onProgress, opts);
  // الاستعادة نجحت (الفشل بيرمي): أوقات الجرد تتكتب معاها، وإلا الرصيد يتضخّم من أول ريلود.
  try {
    rememberRestoredCountTimes(file as Record<string, unknown>, storedUserId());
  } catch {
    /* التخزين رفض: الرقم المخزّن هو اللي يظهر، زي ما كان */
  }
  return result;
}

async function restoreBackupInner(
  file: object,
  onProgress?: (p: RestoreProgress) => void,
  /** المستخدم دوس «كمّل على مسؤوليتي» بعد ما الفحص فشل. مفيش افتراضي غير كده. */
  opts: { proceedWithoutVoucherCheck?: boolean } = {},
): Promise<RestoreResult> {
  /**
   * **الملف بيتظبّط مرة واحدة قبل أي مسار** (٢٥ ديسمبر ٢٠٢٦): مسار الجهاز المحلي ومسار الشركة
   * الاتنين بياخدوا نفس الصفوف المكمّلة، فما فيش مسار بيرجّع سند بلا تاريخ.
   */
  file = fillRestoreKeys(file as Record<string, unknown>);
  await refuseMissingIds(file as Record<string, unknown>);
  /**
   * **أرقام السندات بترجع مع الاسترجاع** (٢٤ ديسمبر ٢٠٢٦): الرقم جزء من السند — ورقة اطُبعت برقم
   * لازم تلاقي سندها بنفس الرقم على الجهاز الجديد. الدمج بيحترم اللي على الجهاز (سند ليه رقم ما
   * بيتغيّرش) وبياخد أعلى عدّاد، فالرقم اللي بعده ما يعيدش رقم اتطبع.
   *
   * **قبل الرجوع المحلي**: الوضع المحلي بيرجع بدري (`restoreLocally`)، فأرقام السندات لازم تندمج
   * قبله وإلا ما تندمجش خالص في النسخة اللي مالهاش سيرفر.
   */
  const savedNumbers = (file as { _meta?: { voucher_numbers?: unknown } })["_meta"]?.voucher_numbers;
  if (savedNumbers && typeof savedNumbers === "object") {
    mergeVoucherNumbers(activeCompanyId() ?? "device", savedNumbers as never);
  }
  /**
   * **محلي بالكامل: الاسترجاع بيكتب على الجهاز** — مفيش نداء سيرفر، ومفيش Guard بيرمي في نص الطريق.
   */
  if (isLocalOnly()) return restoreLocally(file as Record<string, unknown>, onProgress);
  /**
   * **نسخة من حساب تاني مش «موجودة عندك بالفعل»** (١٩ ديسمبر ٢٠٢٦): الـ`id`s عالمية، فصفوف لسه في
   * الحساب القديم بتخلّي الحساب الجديد يتخطى كل حاجة. والكود كان بيرجع بدري على `alreadyThere`
   * **قبل** الترقيم، فالملف ما كانش بيترجع أبدًا والحساب يفضل فاضي والرسالة تقول «اتخطى … كان
   * موجود عندك». دلوقتي: ملف من حساب تاني بيتخطى الاختصار ده ويروح للترقيم على طول.
   */
  const foreign = isForeignBackup(backupAccountId(file as Record<string, unknown>), await currentAccountId());
  const first = await restoreOnce(file, onProgress, opts);
  // ما قدرناش نتأكد إن الصفوف وصلت: ممنوع تتقال «تم» ولا «موجود بالفعل».
  if (first.unverified) return unconfirmed(first.result);
  // الدفتر كله موجود بالفعل: مفيش ترقيم جديد. الترقيم هنا كان بيكتب سندات النسخة فوق سندات
  // الحساب، لأن الفاتورة بتتصادم برقمها والسند مالوش رقم.
  if (first.result.alreadyThere && !foreign) return withAlreadyThere(first.result);
  if (!first.wroteNothing) return withAlreadyThere(first.result);
  // A file that was renumbered into this account once must not be renumbered again: the second run
  // would insert a second copy of everything, because the original ids still clash with the account
  // the file came from.
  const print = await filePrint(file as Record<string, unknown>);
  if (print && readRemappedMark() === print) return first.result;
  const fresh = remapIds(file as Record<string, unknown>);
  if (fresh.rows === 0) throw new Error("restore wrote nothing");
  const second = await restoreOnce(fresh.data, onProgress, opts);
  if (second.unverified) return unconfirmed(second.result);
  if (second.wroteNothing) {
    // ملف من حساب تاني ما اترجعش: السبب مختلف عن «الحساب فيه البيانات بالفعل»، والرسالة تقوله.
    throw new Error(foreign ? "foreign backup restored nothing" : "restore wrote nothing");
  }
  // البصمة بتمنع استرجاع نفس الملف مرتين. لو ما اتسجلتش، الاسترجاع التاني هيكرّر المستندات —
  // فبنقولها في النتيجة، والشاشة بتحذّر بدل ما تسيب المستخدم يكتشف التكرار بعدين.
  const marked = print ? writeRemappedMark(print) : true;
  return marked
    ? withAlreadyThere(second.result)
    : {
        ...second.result,
        warning:
          "الاسترجاع تم، بس الجهاز ما قدرش يسجّل إن الملف ده اترجع — لو رجّعت نفس الملف تاني على نفس الحساب هيتكرر. ما تعملش استرجاع تاني للملف ده.",
      };
}

/**
 * What makes this file this file, for this account: the ids it carries and how many rows there are.
 * Two different backups never share it, and the same file always does.
 */
async function filePrint(file: Record<string, unknown>): Promise<string> {
  let uid = "";
  try {
    const { data } = await supabase.auth.getSession();
    uid = data.session?.user.id ?? "";
  } catch {
    /* a session we cannot read still gets a print, it just cannot be matched to one */
  }
  const parts: string[] = [uid, String((file["_meta"] as { exported_at?: string } | undefined)?.exported_at ?? "")];
  for (const t of ["customers", "products", "invoices", "invoice_items", "payments"]) {
    const rows = file[t];
    if (!Array.isArray(rows)) continue;
    parts.push(`${t}:${rows.length}`);
    for (const r of rows.slice(0, 20)) {
      const id = (r as { id?: unknown }).id;
      if (typeof id === "string") parts.push(id);
    }
  }
  let h = 5381;
  const text = parts.join("|");
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}

const REMAPPED_KEY = "restore-remapped-v1";

function readRemappedMark(): string {
  try {
    return localStorage.getItem(REMAPPED_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Saves the print. False when the device cannot remember it, so the caller can warn. */
function writeRemappedMark(print: string): boolean {
  try {
    localStorage.setItem(REMAPPED_KEY, print);
    return true;
  } catch {
    return false;
  }
}

/** ردّ دالة استرجاع واحدة: اللي اتكتب، واللي مارجعش، وليه. */
interface StepReport {
  applied?: Record<string, number>;
  lost?: Record<string, number>;
  reasons?: Record<string, string>;
  errors?: Record<string, string>;
}

/** دالة استرجاع زيادة: بترجع `missing` لما الميجريشن بتاعها لسه ما اتنفذش على القاعدة. */
async function callRestoreStep(
  fn: string,
  payload: Record<string, unknown>,
): Promise<{ report: StepReport | null; missing: boolean; error: string | null }> {
  const client = supabase as unknown as RpcClient;
  const { data, error } = await client.rpc(fn, { p_data: payload });
  if (error) {
    if (functionNotThere(error)) return { report: null, missing: true, error: null };
    return { report: null, missing: false, error: error.message ?? t("الاسترجاع فشل — جرّب تاني") };
  }
  return { report: (data ?? null) as StepReport | null, missing: false, error: null };
}

const rowsIn = (data: Record<string, unknown>, table: string): number =>
  Array.isArray(data[table]) ? (data[table] as unknown[]).length : 0;

/**
 * **فرع كل مستند بيرجع معاه.** `restore_backup_v2` بتكتب الفواتير والسندات من غير `branch_id`،
 * فكلهم بياخدوا الفرع النشط على الجهاز (ملف فيه ٤ + ٢ على فرعين بيرجع ٦ + ٠). الدالة على القاعدة
 * بتطابق فرع الملف بفرع الحساب بالاسم وترجّع كل مستند لفرعه؛ اللي ملقاش فرع بنفس الاسم بيتقال عدده.
 */
async function restoreBranches(
  data: Record<string, unknown>,
  lost: Record<string, number>,
  lostReasons: Record<string, string>,
  errors: Record<string, string>,
): Promise<void> {
  const documents = rowsIn(data, "invoices") + rowsIn(data, "payments");
  if (documents === 0 || rowsIn(data, "branches") === 0) return;
  const { report, missing, error } = await callRestoreStep("restore_document_branches", {
    branches: data["branches"] ?? [],
    invoices: data["invoices"] ?? [],
    payments: data["payments"] ?? [],
  });
  if (missing) {
    // الفروع هتفضل زي ما هي على فرع واحد، وده لازم يتقال مش يتسكت عليه.
    // اسم الدالة في الكونسول بس: المستخدم مش محتاج يعرف `restore_document_branches`.
    console.warn("[restore] restore_document_branches", error);
    errors["branches"] = t("الاسترجاع مش متجهز على قاعدة البيانات لسه — المستندات رجعت على فرع واحد مش على فروعها");
    return;
  }
  if (error) {
    errors["branches"] = error;
    return;
  }
  const unmapped = Number((report as { unmapped?: unknown } | null)?.unmapped ?? 0);
  if (unmapped > 0) {
    lost["branches"] = unmapped;
    lostReasons["branches"] = `${unmapped} مستند على فرع مش موجود في الحساب ده ومفيش فرع بنفس الاسم — رجعوا على الفرع الافتراضي`;
  }
}

/**
 * **سجل الحركة والإشعارات.** `activity_log` مالهاش سياسة إدخال، و`notifications` ما كانتش في أي
 * دالة استرجاع — الاتنين عمرهم ما رجعوا. `restore_logs` بتكتبهم بصلاحية definer بعد ما تتأكد إن
 * اللي بيستدعيها مدير، وبتحط الشركة والفاعل من الجلسة مش من الملف.
 */
async function restoreLogs(
  data: Record<string, unknown>,
  lost: Record<string, number>,
  lostReasons: Record<string, string>,
  errors: Record<string, string>,
): Promise<number> {
  const logRows = rowsIn(data, "activity_log");
  const noteRows = rowsIn(data, "notifications");
  if (logRows === 0 && noteRows === 0) return 0;
  const { report, missing, error } = await callRestoreStep("restore_logs", {
    activity_log: data["activity_log"] ?? [],
    notifications: data["notifications"] ?? [],
  });
  if (missing) {
    // اسم الدالة في الكونسول بس (نفس القاعدة فوق).
    console.warn("[restore] restore_logs", error);
    errors["activity_log"] = t("الاسترجاع مش متجهز على قاعدة البيانات لسه — {log} حركة و{note} إشعار ما رجعوش", { log: logRows, note: noteRows });
    return 0;
  }
  if (error) {
    errors["activity_log"] = error;
    return 0;
  }
  for (const [table, n] of Object.entries(report?.lost ?? {})) {
    const count = Number(n ?? 0);
    if (count > 0) lost[table] = (lost[table] ?? 0) + count;
  }
  for (const [table, why] of Object.entries(report?.reasons ?? {})) {
    const text = String(why ?? "").trim();
    if (text) lostReasons[table] = text;
  }
  return Object.values(report?.applied ?? {}).reduce((n, x) => n + Number(x ?? 0), 0);
}

async function restoreOnce(
  file: object,
  onProgress?: (p: RestoreProgress) => void,
  opts: { proceedWithoutVoucherCheck?: boolean } = {},
): Promise<{ result: RestoreResult; wroteNothing: boolean; unverified: boolean }> {
  const client = supabase as unknown as RpcClient;
  await ensureCompanyForRestore();
  const [products, customers, suppliers] = (await Promise.all(MERGE_TABLES.map((x) => existingNames(x)))) as [Map<string, string>, Map<string, string>, Map<string, string>];
  // An account with no products, customers or suppliers is an account with no work in it yet.
  const accountLooksEmpty = products.size === 0 && customers.size === 0 && suppliers.size === 0;
  const { data: parsed, merged } = mergeDuplicateNames(file as Record<string, unknown>, { products, customers, suppliers });
  // السند اللي الحساب شايله بالفعل ما يتكتبش تاني. من غير السطر ده، استرجاع نسخة فوق داتا موجودة
  // بيضاعف السندات: الفواتير بتتخطى برقمها والسندات مالهاش رقم (١٩ ديسمبر ٢٠٢٦).
  const already = await dropAlreadyThere(parsed);
  // null = الفحص ما اتنفذش. مفيش «أكمل بالملف كامل» في حالة شك: بنقف ونقول السبب، والقرار
  // (لو عايز يكمّل) بيبقى قرار المستخدم الصريح.
  if (!already && !opts.proceedWithoutVoucherCheck) throw new VoucherCheckUnavailableError();
  const prepared = already ? already.data : parsed;
  let core = 0;
  let reportUnavailable = false;
  const skipped: Record<string, number> = {};
  if (already && already.dropped > 0) skipped["payments"] = already.dropped;
  const steps = restoreSteps(prepared);
  const fileRows = Object.entries(prepared).reduce<number>((n, [k, v]) => (k === "_meta" ? n : n + (Array.isArray(v) ? v.length : 0)), 0);
  const extraPayload: Record<string, unknown> = {};
  // سجل الحركة والإشعارات ليهم دالتهم (`restore_logs`): `restore_extra_v2` بتحاول تكتب
  // `activity_log` من غير صلاحية فبترجع «lost»، و`notifications` مش في قايمتها أصلاً.
  const OWN_STEP = new Set(["activity_log", "notifications"]);
  for (const [k, v] of Object.entries(prepared)) {
    if (CORE_TABLES.includes(k) || k === "app_settings" || k === "_meta" || OWN_STEP.has(k)) continue;
    extraPayload[k] = v;
  }
  // الملف فيه كل الحركات؛ السيرفر بياخد اللي يقبلها بس (شوف `withoutReconcileMovements`).
  Object.assign(extraPayload, withoutReconcileMovements(extraPayload));
  const total = steps.length + 1;
  let done = 0;
  onProgress?.({ done, total, label: steps[0]?.label ?? "" });
  for (const step of steps) {
    // restore_backup_v2 returns what went in and what was skipped. Until that migration is run, the
    // older restore_backup answers with a count alone, which still restores everything it can.
    const v2 = await client.rpc("restore_backup_v2", { p_data: step.payload });
    const answer = v2.data as { total?: number; skipped?: Record<string, number> } | null;
    if (!v2.error && answer && typeof answer === "object") {
      core += Number(answer.total ?? 0);
      for (const k of step.owns) {
        const n = Number(answer.skipped?.[k] ?? 0);
        if (n > 0) skipped[k] = (skipped[k] ?? 0) + n;
      }
    } else {
      if (v2.error && !functionNotThere(v2.error)) {
        const e = new Error(v2.error.message ?? t("الاسترجاع فشل — جرّب تاني"));
        (e as Error & { step?: string }).step = step.label;
        throw Object.assign(e, { doneSteps: done, totalSteps: total });
      }
      reportUnavailable = true;
      const { data, error } = await client.rpc("restore_backup", { p_data: step.payload });
      if (error) {
        const e = new Error(error.message ?? t("الاسترجاع فشل — جرّب تاني"));
        (e as Error & { step?: string }).step = step.label;
        throw Object.assign(e, { doneSteps: done, totalSteps: total });
      }
      core += Number(data ?? 0);
    }
    done++;
    onProgress?.({ done, total, label: steps[done]?.label ?? "" });
  }
  let extra = 0;
  const errors: Record<string, string> = {};
  const lost: Record<string, number> = {};
  const lostReasons: Record<string, string> = {};
  if (Object.keys(extraPayload).length > 0) {
    // restore_extra_v2 answers with what it took, what was already there, and what it could not take
    // and why. The older restore_extra answers with a count alone, so a missing table stayed silent;
    // it is only used until that migration is run.
    const v2 = await client.rpc("restore_extra_v2", { p_data: extraPayload });
    const report = v2.data as { applied_total?: number; lost?: Record<string, number>; reasons?: Record<string, string> } | null;
    if (!v2.error && report && typeof report === "object") {
      extra = Number(report.applied_total ?? 0);
      for (const [table, n] of Object.entries(report.lost ?? {})) {
        const count = Number(n ?? 0);
        if (count > 0) lost[table] = count;
      }
      for (const [table, why] of Object.entries(report.reasons ?? {})) {
        if (typeof why === "string" && why.trim()) lostReasons[table] = why.trim();
      }
      // `errors` is what the database could not write at all. Read when it is there; an older
      // report without it changes nothing.
      const reported = (report as { errors?: Record<string, unknown> }).errors;
      if (reported && typeof reported === "object") {
        for (const [table, why] of Object.entries(reported)) {
          const text = typeof why === "string" ? why.trim() : "";
          if (text) errors[table] = text;
        }
      }
    } else {
      if (v2.error && !functionNotThere(v2.error)) {
        const err = new Error(v2.error.message ?? t("الاسترجاع فشل — جرّب تاني"));
        (err as Error & { step?: string }).step = "الباقي";
        throw Object.assign(err, { doneSteps: done, totalSteps: total });
      }
      reportUnavailable = true;
      try {
        const { data: more, error: extraError } = await client.rpc("restore_extra", { p_data: extraPayload });
        if (!extraError) extra = Number(more ?? 0);
      } catch {
        extra = 0;
      }
    }
  }
  // الفروع بعد ما `restore_extra_v2` تكون كتبت الفروع بالاسم، والسجل والإشعارات من دالتهم.
  await restoreBranches(prepared, lost, lostReasons, errors);
  extra += await restoreLogs(prepared, lost, lostReasons, errors);
  onProgress?.({ done: total, total, label: "" });
  // Nothing written into an empty account means the rows in the file carry ids that already belong to
  // another account, so every insert was skipped as «already there». The caller renumbers and tries
  // once more; if that writes nothing either, it says nothing changed.
  //
  // Counted from the account itself, not from the returned total: `app_settings` is a row that is
  // updated rather than skipped, so a restore that skipped every product, customer and invoice still
  // answers with a number above zero.
  // **الفحص اللي ما اتنفذش مش نجاح** (٢٠ ديسمبر ٢٠٢٦): `null` كانت بتتحوّل `false`، فالاسترجاع
  // بيتعامل معاه كأنه كتب — والشاشة تقول «النسخة دي موجودة على الحساب بالفعل» على حساب فاضي.
  // `null` بقت «مش متأكد» وبتتقال زي ما هي، مش بتتقرا نجاح.
  const landed = fileRows > 0 ? await noneOfTheFileLanded(parsed) : false;
  const wroteNothing = landed === true;
  const alreadyThere = Boolean(already && already.invoicesByNumber > 0 && already.invoicesByNumber === (Array.isArray(prepared["invoices"]) ? (prepared["invoices"] as unknown[]).length : 0));
  return {
    result: { restored: core + extra, extra, skipped, merged, lost, lostReasons, errors, reportUnavailable, alreadyThere },
    wroteNothing,
    unverified: landed === null,
  };
}

/* ---------- bytes ---------- */

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

/* ---------- نسخة المندوب: شغله هو بس ---------- */

/**
 * المندوب ما ياخدش نسخة الشركة الكاملة — فيها أرصدة كل العملاء وتكاليف الشركة. اللي ليه: **شغله هو**.
 * القاعدة اللي مينا قالها (١٨ ديسمبر ٢٠٢٦): «نسخة من شغلك انت — مش فيها بيانات الشركة».
 *
 * **تصدير بس**: مفيش رقم بيتحسب هنا ولا بيتغيّر — الصفوف بتتنقل زي ما هي على الجهاز.
 */
export const REP_TABLES = ["invoices", "invoice_items", "payments", "expenses", "cheques", "customer_visits", "quotations", "rep_advances"] as const;

/** الجداول اللي ليها `created_by` — الباقي بيتفلتر عن طريق المستند اللي بيخصه. */
const OWNED_BY_CREATOR = new Set(["invoices", "payments", "expenses", "cheques", "customer_visits", "quotations", "rep_advances"]);

/**
 * يبني نسخة المندوب من نسخة الجهاز: نفس بناء النسخة الكاملة، وبعدها بيتشال كل صف مش بتاعه.
 * `deviceBackup` مصدره الجهاز، فالشغل ده أوفلاين بالكامل.
 */
export function repBackupOf(backup: Record<string, unknown>, userId: string): Record<string, unknown> {
  const out: Record<string, unknown> = { _meta: { ...(backup["_meta"] as Record<string, unknown> | undefined), scope: "rep", rep: userId, omitted_no_owner: 0 } };
  // الشفافية: الصف اللي مالوش مالك بيتشال (أمان)، بس العدد بيظهر — عشان ما يبقاش نقص في صمت.
  let omitted = 0;
  const mine = (row: unknown): boolean => {
    const r = row as { created_by?: string | null };
    return r?.created_by === userId;
  };
  // الفواتير بتحدد كل حاجة مرتبطة بيها: بنودها وسنداتها.
  const invoiceIds = new Set<string>();
  for (const table of REP_TABLES) {
    const rows = backup[table];
    if (!Array.isArray(rows)) continue;
    if (!OWNED_BY_CREATOR.has(table)) continue;
    const kept = rows.filter(mine);
    omitted += rows.length - kept.length;
    out[table] = kept;
    if (table === "invoices") {
      for (const inv of kept) {
        const id = (inv as { id?: string }).id;
        if (id) invoiceIds.add(id);
      }
    }
  }
  // بنود الفواتير: تبع فاتورة بتاعته.
  const items = backup["invoice_items"];
  if (Array.isArray(items)) {
    out["invoice_items"] = items.filter((it) => {
      const inv = (it as { invoice_id?: string }).invoice_id;
      return !!inv && invoiceIds.has(inv);
    });
  }
  // العملاء اللي تعامل معاهم بس — مش قايمة عملاء الشركة.
  const customers = backup["customers"];
  const parties = new Set<string>();
  for (const table of ["invoices", "payments"]) {
    for (const row of (out[table] as Array<{ party_id?: string | null }> | undefined) ?? []) {
      if (row.party_id) parties.add(row.party_id);
    }
  }
  if (Array.isArray(customers)) {
    out["customers"] = customers.filter((c) => parties.has((c as { id?: string }).id ?? ""));
  }
  // **مش بنصدّر**: أرصدة الشركة، التكاليف، الموردين، الأصناف، إعدادات الشركة، الفريق، تقارير الشركة.
  (out["_meta"] as Record<string, unknown>)["omitted_no_owner"] = omitted;
  return out;
}

/**
 * ملف نسخة المندوب: نفس بناء نسخة الجهاز، وبعدها `repBackupOf` بيشيل اللي مش بتاعه.
 * الاسم بيقول إنها نسخة مندوب، عشان ما تتلخبطش مع نسخة الشركة على الجهاز.
 */
/** عدد الحركات اللي مالهاش مالك في نسخة مندوب — بتتنادى من الشاشة بعد ما الملف يتبني. */
export async function repOmittedCount(file: File): Promise<number> {
  try {
    const parsed = JSON.parse(await gunzip(new Uint8Array(await file.arrayBuffer()))) as object;
    return omittedNoOwner(parsed);
  } catch {
    return 0;
  }
}

export async function repBackupFile(
  userId: string,
  onProgress?: (p: BackupProgress) => void,
): Promise<BackupResult> {
  const full = await deviceBackupFile(onProgress);
  const parsed = JSON.parse(await gunzip(new Uint8Array(await full.file.arrayBuffer()))) as Record<string, unknown>;
  const scoped = repBackupOf(parsed, userId);
  const bytes = await gzip(JSON.stringify(scoped));
  // اليوم بتوقيت القاهرة، مش UTC: ملف اتاخد ١ صباحًا ما يتسمّاش بيوم امبارح.
  const stamp = cairoDay(new Date());
  const file = new File([bytes as unknown as BlobPart], `mandoub-rep-${stamp}.json.gz`, { type: "application/gzip" });
  return { ...full, file };
}

/**
 * **مستندات على الجهاز أحدث من الملف** (٢٠ ديسمبر ٢٠٢٦).
 *
 * الاسترجاع بيمسح اللي على الجهاز ويكتب اللي في الملف. لو الملف قديم، الدفعات اللي بعده بتتمسح
 * ومحدش بياخد باله غير بعد ما يشوف الفروق. الدالة دي بتعدّهم قبل الاسترجاع، والشاشة بتحذّر.
 *
 * بتقارن التواريخ بس، ومش بتقرا أي حاجة من السيرفر — اللي على الجهاز من كاش الشاشة.
 */
export function newerThanFile(
  file: object,
  device: { invoices?: Array<{ id?: string | null; created_at?: string | null }>; payments?: Array<{ id?: string | null; created_at?: string | null }> },
): { fileDocs: number; deviceDocs: number; newer: number; latestFile: string | null; latestDevice: string | null } {
  const rows = (value: unknown): Array<{ id?: string | null; created_at?: string | null }> =>
    Array.isArray(value) ? (value as Array<{ id?: string | null; created_at?: string | null }>) : [];
  const f = file as { invoices?: unknown; payments?: unknown };
  const fileRows = [...rows(f.invoices), ...rows(f.payments)];
  const deviceRows = [...rows(device.invoices), ...rows(device.payments)];
  const at = (r: { created_at?: string | null }) => {
    const t = Date.parse(String(r?.created_at ?? ""));
    return Number.isFinite(t) ? t : null;
  };
  const latest = (list: Array<{ created_at?: string | null }>): string | null => {
    let best: { t: number; iso: string } | null = null;
    for (const r of list) {
      const t = at(r);
      if (t === null) continue;
      const iso = String(r.created_at);
      if (!best || t > best.t) best = { t, iso };
    }
    return best?.iso ?? null;
  };
  const fileIds = new Set(fileRows.map((r) => r?.id).filter(Boolean) as string[]);
  const latestFile = latest(fileRows);
  const cutoff = latestFile ? Date.parse(latestFile) : null;
  // مستند على الجهاز ومش في الملف، وتاريخه بعد آخر مستند في الملف = هيتمسح.
  const newer = cutoff === null
    ? 0
    : deviceRows.filter((r) => {
        if (r?.id && fileIds.has(r.id)) return false;
        const t = at(r);
        return t !== null && t > cutoff;
      }).length;
  return { fileDocs: fileRows.length, deviceDocs: deviceRows.length, newer, latestFile, latestDevice: latest(deviceRows) };
}

/** نص التحذير اللي بيتقال قبل الاسترجاع، أو null لو مفيش مستندات أحدث. */
export function newerFileWarning(
  r: { fileDocs: number; deviceDocs: number; newer: number },
  t: (s: string) => string,
): string | null {
  if (!r.newer) return null;
  return t(
    `الملف أقدم من شغلك: الملف فيه ${r.fileDocs} مستند، وعلى الجهاز ${r.deviceDocs} مستند، وفيه ${r.newer} مستند على الجهاز أحدث من الملف. الاسترجاع بيضيف اللي ناقص بس — اللي بعد تاريخ الملف مش هيترجع. خد نسخة جديدة الأول لو مش متأكد. تكمل؟`,
  );
}
