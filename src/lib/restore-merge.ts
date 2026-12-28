/**
 * **الاسترجاع بيستبدل، مش بيضيف** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة بعد استرجاع مينا).
 *
 * المقاس على جهاز مينا بعد ما استرجع v5: `invoice_items` = ٥٤٬٦٦٨ = ٥٤٬٢٨٧ (الملف) + ٣٨١ سطر
 * مكرر جوّه ٦٠ فاتورة، و١١ رصيد فيهم ٥ غلط، وتصحيحات الملف (L-CR-16729 · L-CR-16720 ·
 * L-CR-16717 · L-CR-16709 · S-16693) ما وصلتش أصلًا.
 *
 * السببين، وكل واحد لوحده كفاية يخرّب الاسترجاع:
 * 1. **البنود بتتجمّع، مش بتتستبدل**: صفوف المستندات (`invoice:<id>`) اللي على الجهاز بتتضاف على
 *    قايمة `invoice_items` (شوف `fillInvoiceItemsMirror`)، ففاتورة الملف بيبقى بنودها مرتين.
 * 2. **الصف الموجود ما بيتحدّثش**: كتابة القاعدة بتسأل «مين ناقص» وتكتب الناقص بس
 *    (`applyDbWrite`)، فصف موجود على الجهاز بقيم قديمة يفضل بقيمه القديمة.
 *
 * القاعدة اللي هنا: **صف الملف بيكسب بالمعرّف**. الصفوف اللي على الجهاز والملف مش شايلها بتفضل
 * زي ما هي — إلا **بنود فاتورة الملف شايلها**: دول بيتستبدلوا بمجموعة الملف كاملة، وإلا التكرار
 * يفضل للأبد.
 *
 * الدوال هنا **بلا أي اعتماديات** (مفيش `import`): منطق صافي بيتقاس لوحده، وبيتستعمل من
 * `restore-local.ts` على صفوف الملف الكبيرة.
 */

export type RestoreRow = Record<string, unknown>;

const idOf = (row: unknown): string => {
  const id = (row as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" && id ? id : "";
};

const invoiceIdOf = (row: unknown): string => {
  const id = (row as { invoice_id?: unknown } | null | undefined)?.invoice_id;
  return typeof id === "string" && id ? id : "";
};

/**
 * قايمة الجهاز + قايمة الملف: الملف بيكسب في كل معرّف، والباقي من الجهاز بيفضل.
 *
 * الصفوف اللي مالهاش معرّف (زي بعض جداول الإعدادات) بتتاخد من الملف وتتساب من الجهاز — مفيش
 * معرّف يعني مفيش «نفس الصف»، ومقارنتهم بالترتيب هتغلط.
 */
export function mergeRowsFileWins(device: unknown[] | undefined, file: unknown[]): unknown[] {
  const out = new Map<string, unknown>();
  const noId: unknown[] = [];
  for (const row of device ?? []) {
    const id = idOf(row);
    if (id) out.set(id, row);
    else if (row && typeof row === "object") noId.push(row);
  }
  for (const row of file) {
    const id = idOf(row);
    if (id) out.set(id, row);
    else noId.push(row);
  }
  return noId.length > 0 ? [...out.values(), ...noId] : [...out.values()];
}

/**
 * بنود الفواتير: **لكل فاتورة شايلها الملف، مجموعة الملف هي البنود** — مفيش سطر من الجهاز ولا من
 * صف مستند بيفضل معاها. والفواتير اللي الملف مش شايلها بتفضل ببنودها زي ما هي.
 *
 * `fileInvoiceIds` هي الفواتير اللي الملف شايلها (رؤوسها + اللي بنودها في الملف) — مش بس اللي
 * بنودها، عشان فاتورة في الملف بلا بنود (خلاص مسددة أو بلا أصناف) بنودها القديمة تتشال كمان.
 */
export function mergeInvoiceItems(opts: {
  device: unknown[];
  docs: unknown[];
  file: unknown[];
  fileInvoiceIds: Set<string>;
}): { rows: unknown[]; replacedInvoices: number; keptFromDevice: number; keptFromDocs: number } {
  const carried = opts.fileInvoiceIds;
  const kept: unknown[] = [];
  const keptIds = new Set<string>();
  let replacedInvoices = 0;
  let keptFromDevice = 0;
  let keptFromDocs = 0;
  const replaced = new Set<string>();

  for (const row of opts.device) {
    const inv = invoiceIdOf(row);
    if (inv && carried.has(inv)) {
      replaced.add(inv);
      continue;
    }
    const id = idOf(row);
    if (id && keptIds.has(id)) continue;
    if (id) keptIds.add(id);
    kept.push(row);
    keptFromDevice += 1;
  }
  /**
   * صفوف المستندات: اللي مالهاش سطر في القايمة بيتضاف (ده اللي بيحصل في `fillInvoiceItemsMirror`)،
   * **إلا** لو الفاتورة من فواتير الملف — دي بنودها من الملف، وأي سطر قديم فيها بيتشال.
   */
  for (const row of opts.docs) {
    const inv = invoiceIdOf(row);
    if (inv && carried.has(inv)) continue;
    const id = idOf(row);
    if (id && keptIds.has(id)) continue;
    if (id) keptIds.add(id);
    kept.push(row);
    keptFromDocs += 1;
  }
  for (const row of opts.file) {
    const id = idOf(row);
    if (id && keptIds.has(id)) continue;
    if (id) keptIds.add(id);
    kept.push(row);
  }
  replacedInvoices = replaced.size;
  return { rows: kept, replacedInvoices, keptFromDevice, keptFromDocs };
}

/**
 * صف المستند لكل فاتورة في الملف: الرأس + بنودها.
 *
 * الشاشة بتفتح الفاتورة من `invoice:<id>` الأول، و`useDeviceInvoiceLines` بتقرا البنود من الصفوف دي
 * **قبل** قايمة `invoice_items`. صف مستند قديم على الجهاز = بنود قديمة على الشاشة، ولو اتكتب بعض
 * الفواتير بس، القارئ اللي بيفضّل الصفوف بيرجّع الجزء ده بس. عشان كده **كل** فاتورة في الملف بياخد
 * صف مستند من الملف.
 */
export function buildInvoiceDocuments(
  invoices: unknown[],
  items: unknown[],
): Array<{ id: string; row: RestoreRow }> {
  const lines = new Map<string, RestoreRow[]>();
  for (const item of items) {
    const inv = invoiceIdOf(item);
    if (!inv || !item || typeof item !== "object") continue;
    const list = lines.get(inv);
    if (list) list.push(item as RestoreRow);
    else lines.set(inv, [item as RestoreRow]);
  }
  const out: Array<{ id: string; row: RestoreRow }> = [];
  for (const invoice of invoices) {
    const id = idOf(invoice);
    if (!id || !invoice || typeof invoice !== "object") continue;
    out.push({ id, row: { ...(invoice as RestoreRow), invoice_items: lines.get(id) ?? [] } });
  }
  return out;
}
