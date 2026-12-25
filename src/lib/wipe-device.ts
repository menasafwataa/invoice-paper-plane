import { clearOfflineMirror, settleMirrorWipe, wipeAllLocalScopes } from "./offline-cache";
import { isLocalOnly } from "./local-only";
import { storedUserId } from "./auth-session";
import { writeQueuedRows } from "./write-queue";

/**
 * **«امسح بياناتي» على الجهاز** (٢٥ ديسمبر ٢٠٢٦، vc285 — طلب مينا ٢٠ ديسمبر: «مسح بياناتي» بخمس
 * تحذيرات).
 *
 * الزر كان موجود، بس اللي بينفّذ دالة على السيرفر (`delete_my_data`) — والشركة المحلية مالهاش
 * سيرفر، فالزر ميّت. المستخدم اللي عنده بيانات بايظة (سندات اتحذفت وفضلت في مكان، أرقام مش متطابقة)
 * مكانش قادر ينضّف حاجة، والاسترجاع من النسخة الاحتياطية بيضيف بس ومش بيرجّع الجهاز لحالة النسخة.
 *
 * القاعدة هنا: **قايمة صريحة** للمفاتيح اللي بتتمسح (مفيش «امسح كل حاجة»)، و**قايمة استثناءات**
 * للي ممنوع يتمسح: الجلسة (وإلا المستخدم يتطرد)، الترخيص، والنسخ الاحتياطية (هي طريق الرجوع
 * الوحيد). أي مفتاح مش في القايمتين بيفضل زي ما هو.
 */
export const DEVICE_WIPE_PREFIXES = [
  "owrites-v1", // الطابور
  "oqueue-v", // طابور الأوامر
  "ocache-v", // المرآة (وبتتشال كمان بـclearOfflineMirror)
  "offline", // مفاتيح النسخة القديمة
  "order-done-v1", // خريطة «الطلبية بقت فاتورة»
  "party-locations-v", // آخر موقع لكل طرف
  "payments-sync-v", // علامة مزامنة السندات
  "scope-v", // نطاق الجهاز (بيتبني تاني)
  "scope-branches-v",
  "items-coverage", // تغطية بنود الفواتير
  "backup-pending", // نسخة معلّقة (مش النسخة المحفوظة)
] as const;

/** ممنوع يتمسح: الجلسة، الترخيص، والنسخ الاحتياطية. */
export const DEVICE_WIPE_KEEP = [
  "sb-local-auth-token",
  "license",
  "backup-last-file",
  "backup:",
] as const;

function isKept(key: string): boolean {
  return DEVICE_WIPE_KEEP.some((k) => key === k || key.startsWith(k));
}

/**
 * بتمسح بيانات المستخدم من الجهاز. بترجّع عدد المفاتيح اللي اتشالت.
 *
 * `clearOfflineMirror` بتشيل المرآة وخطوط الفواتير وعلامة «لايف»، وبعدها المفاتيح اللي في القايمة
 * فوق واللي شايلة معرّف المستخدم. النسخ الاحتياطية والجلسة والترخيص ما بتتلمسش.
 */
export async function wipeMyDataOnDevice(userId: string): Promise<number> {
  if (!userId) return 0;
  clearOfflineMirror(userId);
  /**
   * **المسح بيتنفّذ فعلًا قبل ما الدالة ترجع** (٢٥ ديسمبر ٢٠٢٦، قياس مينا: «امسح كل البيانات» →
   * مفيش حذف، الفواتير لسه، ومفيش رسالة نجاح ولا خطأ).
   *
   * السببين: (١) مسح سجلات IndexedDB كان بيمشي في الخلفية والدالة بترجع قبله، (٢) وكان بيمسح نطاق
   * المعرّف الحالي بس — والجهاز كان فيه معرّف محلي تاني البيانات مكتوبة تحته. دلوقتي بنمسح كل
   * النطاقات المحلية وبنستنى المسح.
   */
  if (isLocalOnly()) await wipeAllLocalScopes();
  await settleMirrorWipe();
  // الطابور بيتفضّى صراحةً كمان: المرآة مش شايلاه، والكتابة فيه بتتمسح بكتابة قايمة فاضية.
  try {
    writeQueuedRows(userId, []);
  } catch {
    // التخزين مقفول: مفيش طابور يتشال.
  }
  let removed = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }
    for (const k of keys) {
      if (isKept(k)) continue;
      const inList = DEVICE_WIPE_PREFIXES.some((p) => k.startsWith(p));
      const forUser = k.includes(userId);
      if (!inList && !forUser) continue;
      localStorage.removeItem(k);
      removed += 1;
    }
  } catch {
    // التخزين مقفول: مفيش مفاتيح تتشال.
  }
  return removed;
}

/**
 * أرقام الشاشة في الوضع المحلي: **من الجهاز**، مش من السيرفر.
 *
 * نفس السطور اللي الشاشة بتعرضها (`COUNTED_ROWS`)، واللي مش مقروء على الجهاز بيتكتب «—» بدل صفر
 * كاذب. الأرقام دي هي اللي بتتمرر للنسخة الاحتياطية قبل المسح.
 */
export async function deviceDeleteCounts(): Promise<Record<string, number>> {
  const { readAll } = await import("./read-all");
  const { pendingAsInvoices } = await import("./pending");
  const { readQueue } = await import("./offline-queue");
  /**
   * **العدّ من نفس مصدر المستندات** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: الملخص قال «٢ فاتورة» والموجود
   * ٣ — فاتورة الشراء `L-PU-00003` كانت لسه في الطابور). القوايم بتقرا (الجهاز + الطابور)، وملخص
   * الحذف كان بيقرا الجهاز بس — فمستند بيتحسب في القايمة ومش بيتحسب في التحذير.
   */
  const savedInvoices = (await readAll("invoices").catch(() => [])) as Array<{ invoice_items?: unknown[] }>;
  const queuedInvoices = (() => {
    try {
      const uid = storedUserId();
      return uid ? (pendingAsInvoices(readQueue(uid)) as unknown as Array<{ invoice_items?: unknown[] }>) : [];
    } catch {
      return [];
    }
  })();
  const seen = new Set(savedInvoices.map((r) => String((r as { id?: string }).id ?? "")));
  const invoices = [...savedInvoices, ...queuedInvoices.filter((r) => !seen.has(String((r as { id?: string }).id ?? "")))];
  const parties = (await readAll("parties").catch(() => [])) as Array<{ party_type?: string }>;
  // المفاتيح أسماء الجداول زي `COUNTED_ROWS` بالحرف. `-1` معناها «مش مقروء على الجهاز» والشاشة
  // بتعرضها «—»، عشان ما نكتبش صفر كاذب.
  return {
    invoices: invoices.length,
    invoice_items: invoices.reduce((n, i) => n + (Array.isArray(i.invoice_items) ? i.invoice_items.length : 0), 0),
    customers: parties.filter((p) => p.party_type !== "supplier").length,
    suppliers: parties.filter((p) => p.party_type === "supplier").length,
    products: ((await readAll("products").catch(() => [])) as unknown[]).length,
    payments: ((await readAll("payments").catch(() => [])) as unknown[]).length,
    expenses: ((await readAll("expenses").catch(() => [])) as unknown[]).length,
    quotations: -1,
    customer_visits: -1,
  };
}
