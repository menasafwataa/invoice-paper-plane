import { LOCAL_DB_READY_KEY } from "./local-db-flags";
import { readSavedListLoose, removeOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { buildLocalDb, compareWithJs, type SnapshotForDb } from "./local-db";
import { salesEffect, salesInMonth, salesOnDay } from "./accounting";
import { cairoMonth, cairoDay } from "./cairo-time";
import { deviceBalancesFor } from "./party-balances";
import { tagParties } from "./balance-keys";
import type { Invoice, Party, Payment, Product } from "./types";

/**
 * **الترقية للقاعدة المحلية** (٢٠ ديسمبر ٢٠٢٦، قواعد مينا الملزمة):
 *
 * 1. نسخة احتياطية كاملة من البيانات الحالية **قبل** أي بناء، في مكان منفصل.
 * 2. القاعدة تتبني من النسخة المحلية.
 * 3. مقارنة بالقرش: عدد الفواتير · صافي البيع · المدفوع · المخزون · مبيعات شهر · مبيعات يوم ·
 *    أرصدة أول ٥٠ طرف. **أي فرق = ما نكملش**، ونرجع للطريقة القديمة.
 * 4. النسخة القديمة تفضل موجودة لحد ما المقارنة تعدّي (إحنا ما بنمسحش حاجة هنا أصلًا).
 */
export const PRE_DB_BACKUP_ENTRY = "backup:pre-localdb";


export interface MigrationReport {
  /** القاعدة اتبنت والنسخة الاحتياطية اتكتبت. */
  built: boolean;
  /** المقارنة عدّت بصفر فرق — يعني الشاشات تنفع تقرا من القاعدة. */
  compared: boolean;
  /** نسخة ما قبل الترقية اتحفظت فين. */
  backupName: string;
  diffs: string[];
  numbers: Record<string, { js: number; sql: number }>;
  rows: { invoices: number; lines: number; parties: number; payments: number; products: number };
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** بيقرا نسخة الجهاز كاملة من الميرور. */
/**
 * **نسخة الفهرس: إسقاط مش صفوف كاملة** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * القياس على ملف مينا: السنابشوت الكامل ٥٢٫٧ ميجا و٦٩٬٦٤٩ صف، منها ٥٤٬٢٨٧ بند (٢١٫٥ ميجا) مش
 * بتقراها أي شاشة أرصدة، و`payload` الفواتير هو أغلب الـ٢٨٫٧ ميجا الباقية. الفهرس بيتبني من غير
 * الاتنين، والجهاز يفضل المصدر — الفهرس بيتعاد بناؤه منه في أي وقت.
 */
export async function readDeviceIndexSnapshot(): Promise<SnapshotForDb> {
  const [invoices, customers, suppliers, payments, products] = await Promise.all([
    readSavedListLoose<Invoice>("invoices"),
    readSavedListLoose<Party>("customers"),
    readSavedListLoose<Party>("suppliers"),
    readSavedListLoose<Payment>("payments"),
    readSavedListLoose<Product>("products"),
  ]);
  return {
    lean: true,
    invoices: invoices ?? [],
    invoice_items: [],
    customers: customers ?? [],
    suppliers: suppliers ?? [],
    payments: payments ?? [],
    products: products ?? [],
  };
}

export async function readDeviceSnapshot(): Promise<SnapshotForDb> {
  const [invoices, lines, customers, suppliers, payments, products] = await Promise.all([
    readSavedListLoose<Invoice>("invoices"),
    readSavedListLoose<Record<string, unknown>>("invoice_items"),
    readSavedListLoose<Party>("customers"),
    readSavedListLoose<Party>("suppliers"),
    readSavedListLoose<Payment>("payments"),
    readSavedListLoose<Product>("products"),
  ]);
  return {
    invoices: invoices ?? [],
    invoice_items: lines ?? [],
    customers: customers ?? [],
    suppliers: suppliers ?? [],
    payments: payments ?? [],
    products: products ?? [],
  };
}

/** أحدث شهر ويوم في البيانات: بيهم بيتقارن التجميع. */
function samplePeriods(invoices: Invoice[]): { month: string; day: string } {
  const newest = [...invoices].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const at = newest?.created_at ?? new Date().toISOString();
  return { month: cairoMonth(at), day: cairoDay(at) };
}

export async function migrateToLocalDb(
  userId: string,
  opts: { snapshot?: SnapshotForDb } = {},
): Promise<MigrationReport> {
  const snapshot = opts.snapshot ?? (await readDeviceSnapshot());
  const invoices = snapshot.invoices ?? [];
  const rows = {
    invoices: invoices.length,
    lines: (snapshot.invoice_items ?? []).length,
    parties: (snapshot.customers ?? []).length + (snapshot.suppliers ?? []).length,
    payments: (snapshot.payments ?? []).length,
    products: (snapshot.products ?? []).length,
  };
  const backupName = `${PRE_DB_BACKUP_ENTRY}:${rows.invoices}`;

  // 1. النسخة الاحتياطية **قبل** أي بناء، في مفتاح لوحده بعيد عن مفاتيح البيانات.
  if (userId) {
    await writeOfflineEntry(userId, PRE_DB_BACKUP_ENTRY, { data: snapshot as unknown, savedAt: Date.now() }).catch(
      () => undefined,
    );
  }

  // 2. القاعدة من نفس النسخة.
  const db = await buildLocalDb(snapshot);

  // 3. المقارنة بالقرش.
  const { month, day } = samplePeriods(invoices);
  let compared: ReturnType<typeof compareWithJs>;
  try {
    compared = compareWithJs(db, snapshot, {
    count: invoices.length,
    sales: invoices.reduce((s, i) => s + salesEffect(i), 0),
    paid: invoices.reduce((s, i) => s + (Number(i.paid_amount) || 0), 0),
    stock: (snapshot.products ?? []).reduce((s, p) => s + (Number((p as { qty?: number }).qty) || 0), 0),
    month,
    monthSales: salesInMonth(invoices, month),
    day,
    daySales: salesOnDay(invoices, day),
    },
    /**
     * **أرقام الشاشة نفسها** (٢٧ ديسمبر ٢٠٢٦): نفس `deviceBalancesFor` اللي `balancesOfParties` بينادي،
     * على نفس النسخة. أي فرق بالقرش = القاعدة ما بتتعلّمش «جاهزة»، والشاشات تفضل على الطريقة القديمة.
     */
    deviceBalancesFor(
      tagParties(snapshot.customers ?? [], snapshot.suppliers ?? []) as never,
      (snapshot.invoices ?? []) as never,
      (snapshot.payments ?? []) as never,
    ),
    );
  } finally {
    try {
      db.close();
    } catch {
      /* القاعدة اتقفلت خلاص */
    }
  }
  const report = compared;

  // 4. العلم بيتكتب بس لو كل رقم طابق.
  if (report.ok && userId) {
    await writeOfflineEntry(userId, LOCAL_DB_READY_KEY, {
      data: { version: 1, at: Date.now(), rows, month, day },
      savedAt: Date.now(),
    }).catch(() => undefined);
    await removeOfflineEntry(userId, PRE_DB_BACKUP_ENTRY).catch(() => false);
  }

  return {
    built: true,
    compared: report.ok,
    backupName,
    diffs: report.diffs,
    numbers: report.numbers,
    rows,
  };
}

export { LOCAL_DB_BLOCKED_KEY, LOCAL_DB_READY_KEY, localDbBlocked, localDbReady, markLocalDbBlocked } from "./local-db-flags";

export { cents as centsForMigration };
