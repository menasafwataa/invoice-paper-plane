import { writeOfflineEntry } from "./offline-cache";
import type { Product } from "./types";

/**
 * **استرجاع الأصناف بس، من ملف النسخة الاحتياطية** (٢٩ ديسمبر ٢٠٢٦، ٤٤٠).
 *
 * القياس: جهاز مينا بيقول «٦ صنف في الجهاز» في حين إن ملف نسخته (٢٨/١٢) فيه **٣٩١ صنف**. الأصناف
 * جزء من بياناته، فمفيش كتابة من غير موافقته: الدالة دي بتحسب **خطة** بس (كام قبل، كام في الملف،
 * كام هيزيد، كام موجود ومش هيتلمس) وبتعرضها؛ التنفيذ دالة تانية، ومحدش بينادي عليها غير بموافقته.
 *
 * قواعد ثابتة:
 * - **الضمّ بالمعرّف**: الموجود على الجهاز بيكسب (ما بيتكتبش فوقه)، والناقص بس هو اللي بيتضاف.
 * - **مفيش حذف**: الطول ما بينقصش أبدًا، والكتابة بتتم **من غير** `allowShrink` — فحارس «ما ينقصش»
 *   في `offline-cache` بيقف في وش أي محاولة تقليص بالغلط.
 * - **صف بلا معرّف ما بيتضافش**: بيتكرر في كل استرجاع، ومحدش يقدر يشيله بعدين.
 * - **جدول واحد**: `products` بس. لا فواتير ولا بنود ولا أرصدة ولا عملاء.
 */
export type ProductsRestorePlan = {
  /** عدد الأصناف على الجهاز دلوقتي. */
  device: number;
  /** عدد صفوف الأصناف في الملف. */
  file: number;
  /** هيزيد (معرّفاته مش على الجهاز). */
  add: number;
  /** موجود بالمعرّف — مش هيتلمس. */
  keep: number;
  /** صفوف في الملف بلا معرّف — ما بتتضافش. */
  noId: number;
  /** أول ٣ أسماء من اللي هيزيدوا، عشان مينا يشوف بعينه. */
  addNames: string[];
};

type Row = Record<string, unknown>;

const idOf = (row: unknown): string => String((row as Row | null)?.["id"] ?? "");

/** صفوف الأصناف في ملف النسخة. ملف مش فيه `products` بيرجّع قايمة فاضية، مش خطأ. */
export function fileProductRows(parsed: object): Row[] {
  const rows = (parsed as { products?: unknown })?.products;
  return Array.isArray(rows) ? (rows as Row[]) : [];
}

export function planProductsRestore(fileRows: Row[], deviceRows: unknown[]): ProductsRestorePlan {
  const deviceIds = new Set(deviceRows.map(idOf).filter(Boolean));
  const seen = new Set<string>();
  const addRows: Row[] = [];
  let keep = 0;
  let noId = 0;
  for (const row of fileRows) {
    const id = idOf(row);
    if (!id) {
      noId += 1;
      continue;
    }
    if (deviceIds.has(id) || seen.has(id)) {
      keep += 1;
      continue;
    }
    seen.add(id);
    addRows.push(row);
  }
  return {
    device: deviceRows.length,
    file: fileRows.length,
    add: addRows.length,
    keep,
    noId,
    addNames: addRows.slice(0, 3).map((row) => String(row["name"] ?? "")).filter(Boolean),
  };
}

export type ProductsRestoreResult =
  | { ok: true; before: number; after: number; added: number; kept: number }
  | { ok: false; before: number; error: string };

/**
 * التنفيذ. **ما بتتناداش غير لما مينا يقول أيوه** — وهي بتقول اللي حصل بالأرقام، أو السبب لو فشلت.
 */
export async function writeProductsRestore(
  userId: string,
  fileRows: Row[],
  deviceRows: unknown[],
): Promise<ProductsRestoreResult> {
  const before = deviceRows.length;
  const merged = [...(deviceRows as Product[])];
  const ids = new Set(deviceRows.map(idOf).filter(Boolean));
  for (const row of fileRows) {
    const id = idOf(row);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    merged.push(row as unknown as Product);
  }
  if (merged.length < before) return { ok: false, before, error: "النتيجة أقصر من اللي على الجهاز — اتلغت" };
  try {
    await writeOfflineEntry(userId, "products", { data: merged, savedAt: Date.now() });
    return { ok: true, before, after: merged.length, added: merged.length - before, kept: before };
  } catch (e) {
    return { ok: false, before, error: e instanceof Error ? e.message : String(e) };
  }
}
