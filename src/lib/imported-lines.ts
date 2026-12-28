import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { saveInFlight } from "./save-deadline";
import { yieldToUi } from "./sync-scheduler";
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
/**
 * **الملف المضغوط أو الخام، أيهما موجود** (٢٨ ديسمبر ٢٠٢٦). في الريبو الملف `imported-lines.json.gz`
 * (١٬٠٦٠٬٩١٥ بايت، gzip حقيقي)، لكن الـAPK اللي اتبنى (`1.9.415`) جوّاه
 * `assets/public/imported-lines.json` **من غير ضغط** (١٤٬٨٣٠٬٠٥٧ بايت) ومفيش نسخة `.gz`. الكود كان
 * بيطلب `.gz` بس، و`catch` بيرجّع `null` بهدوء — يعني ٩٬٠٠٠ فاتورة مستوردة بتفضل بلا بنود من غير أي
 * رسالة. القارئ بقى يجرّب الاسمين، ويكشف الضغط من أول بايتين (1f 8b) بدل ما يفترضه من الاسم.
 */
const BUNDLE_URLS = ["/imported-lines.json.gz", "/imported-lines.json"] as const;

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
  for (const url of BUNDLE_URLS) {
    try {
      const res = await fetch(url, { cache: "force-cache" });
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length === 0) continue;
      const gzipped = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
      const text = gzipped
        ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
        : new TextDecoder().decode(bytes);
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) return parsed as InvoiceItem[];
    } catch {
      // الاسم ده مش موجود أو مش مقروء: بنجرّب اللي بعده، وآخر الدايرة بيرجّع null.
    }
  }
  return null;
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
  /**
   * **التعمير ما يزاحمش حفظ المستخدم** (٣٠ ديسمبر ٢٠٢٦، مينا: «شاشة حفظ واقفة» + «تجميد أثناء
   * التنقل»). التعمير بيكتب صف واحد فيه البنود كلها (٢٤ ميجا على بيانات مينا)، ولو اشتغل في نفس
   * لحظة حفظ فاتورة، الحفظ بيستنى القاعدة. بنستنى الحفظ يخلص (بحد أقصى ١٠ ثواني) وبعدين نكمّل.
   */
  for (let waited = 0; waited < 40 && saveInFlight(); waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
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
  /**
   * **الدمج على دفعات** (٣٠ ديسمبر ٢٠٢٦): ٥٤ ألف بند كانت بتتمر كلها في مهمة واحدة على الـmain
   * thread قبل الكتابة، فالواجهة متجمدة. كل ٢٠٠٠ صف بنسلّم الشاشة (`yieldToUi`) وبعدين نكمّل.
   * (الكتابة نفسها صف واحد في المخزن — تقسيمها معناه تغيير شكل التخزين على بيانات مينا، وممنوع.)
   */
  let sinceYield = 0;
  for (const list of ok.values()) {
    for (const r of list) {
      merged.push(r);
      added += 1;
      sinceYield += 1;
      if (sinceYield >= 2000) {
        sinceYield = 0;
        await yieldToUi();
      }
    }
  }
  if (added > 0) {
    await writeOfflineEntry(uid, "invoice_items", {
      data: merged,
      savedAt: Date.now(),
      queryKey: ["invoice_items"],
    } as never);
  }
  /**
   * **العلامة بتتقفل لما ميبقاش فيه حاجة تتضاف** (٣٠ ديسمبر ٢٠٢٦): كانت بتتقفل بس لو مفيش ولا فاتورة
   * اتخطّت — وفاتورة واحدة «مش على الجهاز» كانت بتخلي التعمير يقرا الملف (١٤٫٨ ميجا) ويفكّه من جديد
   * على كل فتحة، كل مرة، للأبد. لو `added` صفر يبقى مفيش جديد يتكتب، والشغل خلص.
   * الفواتير اللي فشلت في التحقق بتفضل بلا بنود زي ما هي — الحارس في `validateBundle` ما اتغيّرش.
   *
   * **وشرط `invoices.length > 0`**: جهاز لسه ما نزّلش قايمة الفواتير (تثبيت جديد أو استرجاع لسه
   * بيكتب) كانت كل الصفوف هتتخطى «مش على الجهاز» و`added` يبقى صفر — فالعلامة تتقفل والتعمير ما
   * يشتغلش أبدًا. ساعتها ما بنقفلش العلامة، والمرة الجاية بيكمّل.
   */
  const done = skipped.length === 0 || (added === 0 && invoices.length > 0);
  if (done) {
    try {
      localStorage.setItem(DONE_KEY(uid), JSON.stringify({ at: Date.now(), rows: added }));
    } catch {
      /* العلامة مساعدة */
    }
  }
  return { rows: added, invoices: ok.size, skipped, done };
}
