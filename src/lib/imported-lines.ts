import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { storedUserId } from "./auth-session";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **بنود الفواتير المستوردة: تعبئة مرة واحدة من ملف داخل التطبيق** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الفواتير المستوردة من البرنامج القديم (ق-N) اتحفظت على الجهاز بترويساتها بس: جهاز مينا فيه
 * ١٠٬٦٢٣ فاتورة مستوردة، **١٧٢١ منهم بس** ليهم بنود — يعني ٩٠٠٠ فاتورة بتفتح فاضية، والبرنامج محلي
 * فمفيش حاجة بتجيب البنود.
 *
 * قاعدة البيانات القديمة (SQLite) فيها ٦٧٬٧٨٠ بند. اتطابقوا مع الفواتير بـ(اليوم + subtotal)،
 * واتأكد لكل فاتورة إن **مجموع بنودها = subtotal بالقرش** قبل ما تتكتب. الملف بيوصل مع البناء
 * (`public/imported-lines.json.gz`)، وبيتطبّق في الخلفية بعد ما الشاشة ترسم، مرة واحدة، وبيقف
 * ويكمّل من حيث وقف لو البرنامج اتقفل في النص.
 *
 * الملف مش بيلمس أي رقم: البنود مش داخلة في حساب أي إجمالي موجود.
 */

const DONE_KEY = (uid: string) => `imported-lines:v1:${uid}`;
const BUNDLE_URL = "/imported-lines.json.gz";

export interface FillReport {
  /** صفوف اتكتبت في هذا التشغيل. */
  rows: number;
  /** فواتير بقى ليها بنود في هذا التشغيل. */
  invoices: number;
  /** فواتير اتفلتت: مجموع بنودها مش مطابق، أو مالهاش أصل. */
  skipped: Array<{ invoice: string; why: string; expected: number; got: number }>;
  /** خلص الملف كله. */
  done: boolean;
}

/** الأرقام اللي الملف بيعدها: تُستخدم في التحقق قبل الكتابة وبعدها. */
export function validateBundle(rows: InvoiceItem[], invoices: Invoice[]): { ok: Map<string, InvoiceItem[]>; skipped: FillReport["skipped"] } {
  const byInvoice = new Map<string, InvoiceItem[]>();
  for (const r of rows) {
    if (!r?.invoice_id) continue;
    const list = byInvoice.get(r.invoice_id) ?? [];
    list.push(r);
    byInvoice.set(r.invoice_id, list);
  }
  const totals = new Map(invoices.map((i) => [i.id, Number(i.subtotal) || 0]));
  const ok = new Map<string, InvoiceItem[]>();
  const skipped: FillReport["skipped"] = [];
  for (const [invoiceId, list] of byInvoice) {
    const expected = Math.round((totals.get(invoiceId) ?? 0) * 100) / 100;
    const got = Math.round(list.reduce((s, r) => s + (Number(r.total) || 0), 0) * 100) / 100;
    // فاتورة مش في القايمة: منعرفش subtotal بتاعها، فمش بنكتب.
    if (!totals.has(invoiceId)) { skipped.push({ invoice: invoiceId, why: "not-on-device", expected: 0, got }); continue; }
    if (Math.abs(got - expected) > 0.005) { skipped.push({ invoice: invoiceId, why: "sum-mismatch", expected, got }); continue; }
    ok.set(invoiceId, list);
  }
  return { ok, skipped };
}

async function readBundle(): Promise<InvoiceItem[] | null> {
  try {
    const res = await fetch(BUNDLE_URL, { cache: "force-cache" });
    if (!res.ok || !res.body) return null;
    const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
    const text = await new Response(stream).text();
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as InvoiceItem[]) : null;
  } catch {
    return null;
  }
}

/**
 * يشتغل مرة واحدة على الجهاز. بيرجع `null` لما مفيش حاجة تتعمل (خلص قبل كده، أو مفيش مستخدم).
 * ما بيرميش: أي فشل بيسيب العلامة مفتوحة عشان المرة الجاية تكمّل.
 */
export async function applyImportedLinesOnce(): Promise<FillReport | null> {
  if (typeof window === "undefined") return null;
  const uid = storedUserId();
  if (!uid) return null;
  try {
    if (localStorage.getItem(DONE_KEY(uid))) return null;
  } catch {
    return null;
  }
  const rows = await readBundle();
  if (!rows || rows.length === 0) return null;
  const invoices = (await readOfflineEntry<Invoice[]>("invoices", uid)) ?? [];
  if (!Array.isArray(invoices) || invoices.length === 0) return null;
  const existing = (await readOfflineEntry<InvoiceItem[]>("invoice_items", uid)) ?? [];
  const haveLines = new Set((Array.isArray(existing) ? existing : []).map((r) => r?.invoice_id).filter(Boolean) as string[]);
  const pending = rows.filter((r) => r?.invoice_id && !haveLines.has(r.invoice_id));
  const { ok, skipped } = validateBundle(pending, invoices);
  let added = 0;
  const merged: InvoiceItem[] = [...(Array.isArray(existing) ? existing : [])];
  for (const list of ok.values()) {
    for (const r of list) {
      merged.push(r);
      added += 1;
    }
  }
  if (added > 0) {
    await writeOfflineEntry(uid, "invoice_items", {
      data: merged,
      savedAt: Date.now(),
      queryKey: ["invoice_items"],
    } as never);
  }
  // الفواتير اللي فشلت في التحقق بتفضل بلا بنود، والعلامة بتتقفل بس لما كل حاجة عدّت.
  const done = skipped.length === 0;
  if (done) {
    try {
      localStorage.setItem(DONE_KEY(uid), JSON.stringify({ at: Date.now(), rows: added }));
    } catch {
      /* العلامة مساعدة */
    }
  }
  return { rows: added, invoices: ok.size, skipped, done };
}
