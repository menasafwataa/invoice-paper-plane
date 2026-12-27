/**
 * أرقام النسخة الاحتياطية: عدد صفوف ومجموع الفلوس لكل جدول.
 *
 * «النسخة شكلها تمام» مش تحقق. التحقق إن الأعداد والمجاميع في الملف تطابق اللي على الجهاز واللي على
 * السيرفر. الشاشة بتعرضها قبل أي استرجاع، والاختبارات بتقارنها — عشان الاسترجاع ما يبقاش قمار
 * (م١ من خطة «محلي بالكامل»، ١٦ ديسمبر ٢٠٢٦).
 */

/** الأعمدة اللي مجموعها بيفرق: أعمدة الفلوس والكميات، مش أي عمود رقمي. */
export const MONEY_COLUMNS: Record<string, string[]> = {
  invoices: ["total", "paid_amount", "subtotal", "discount"],
  payments: ["amount"],
  expenses: ["amount"],
  quotations: ["total"],
  cheques: ["amount"],
  rep_advances: ["amount"],
  orders: ["total"],
  // **الحركة بتتكتب بعمود `qty`** (٢٧ ديسمبر ٢٠٢٦): القايمة كانت بتجمع `delta`، والعمود ده مش موجود
  // في صفوف الملف (`deriveInvoiceMovements` و`queueRowsFor` بيكتبوا `qty`) — فمجموع الحركات كان صفر
  // على الطرفين، وملف ضيّع كل حركة كان بيعدّي التحقق لو عدد الصفوف اتطابق. الاتنين بيتجمعوا: `delta`
  // لملفات قديمة، و`qty` للي بيتكتب دلوقتي.
  stock_movements: ["qty", "delta"],
  product_stock: ["qty"],
  // **التكلفة وأسعار البيع**: كان التحقق بيعدّ الكمية بس، فملف صفّر التكلفة (٥,٢٥٠ ج) والأسعار
  // كان بيطلع «النسخة مطابقة» — وربح كل فاتورة بيتحسب من `unit_cost`.
  products: ["qty", "cost_price", "sale_price"],
  invoice_items: ["total", "price", "unit_cost"],
  /**
   * **الرصيد الافتتاحي** (٢٠ ديسمبر ٢٠٢٦): كان بره التحقق خالص. ملف صفّر أرصدة العملاء الافتتاحية
   * بيطابق في عدد الصفوف وفي كل أعمدة الفواتير، والتحقق يقول «مطابق» — وكل رصيد في البرنامج اتحرك.
   * حد الائتمان كمان: تصفيره ما بيكسرش رقم، بس بيشيل تحذير الحد من كل فاتورة.
   */
  customers: ["opening_balance", "credit_limit"],
  suppliers: ["opening_balance"],
};

export interface BackupNumbers {
  /** عدد الصفوف لكل جدول في الملف. */
  rows: Record<string, number>;
  /** مجموع كل عمود فلوس، بمفتاح «الجدول.العمود». */
  money: Record<string, number>;
  totalRows: number;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** بيقرا ملف نسخة ويطلّع أرقامه. ما بيوقعش على ملف ناقص أو مش نسخة. */
export function backupNumbers(parsed: object): BackupNumbers {
  const data = (parsed ?? {}) as Record<string, unknown>;
  const rows: Record<string, number> = {};
  const money: Record<string, number> = {};
  let totalRows = 0;
  for (const [table, value] of Object.entries(data)) {
    if (table === "_meta" || !Array.isArray(value)) continue;
    rows[table] = value.length;
    totalRows += value.length;
    for (const column of MONEY_COLUMNS[table] ?? []) {
      let sum = 0;
      let seen = false;
      for (const row of value) {
        if (!row || typeof row !== "object") continue;
        const n = num((row as Record<string, unknown>)[column]);
        if (n === null) continue;
        sum += n;
        seen = true;
      }
      if (seen) money[`${table}.${column}`] = round2(sum);
    }
  }
  return { rows, money, totalRows };
}

/** سطور التقرير اللي تتطبع على الشاشة: «الجدول: عدد الصفوف · مجموع كل عمود». */
export function numbersLines(n: BackupNumbers): string[] {
  return Object.entries(n.rows)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([table, count]) => {
      const sums = Object.entries(n.money)
        .filter(([key]) => key.startsWith(`${table}.`))
        .map(([key, value]) => `${key.slice(table.length + 1)}: ${value}`);
      return sums.length ? `${table}: ${count} · ${sums.join(" · ")}` : `${table}: ${count}`;
    });
}

/** الفروق بين نسختين (أو بين نسخة والجهاز): كل سطر بيقول الاسم والقيمتين. */
export function numbersDiff(a: BackupNumbers, b: BackupNumbers): string[] {
  const out: string[] = [];
  for (const table of [...new Set([...Object.keys(a.rows), ...Object.keys(b.rows)])].sort()) {
    const x = a.rows[table] ?? 0;
    const y = b.rows[table] ?? 0;
    if (x !== y) out.push(`${table}: ${x} → ${y}`);
  }
  for (const key of [...new Set([...Object.keys(a.money), ...Object.keys(b.money)])].sort()) {
    const x = a.money[key] ?? 0;
    const y = b.money[key] ?? 0;
    if (Math.abs(x - y) > 0.004) out.push(`${key}: ${x} → ${y}`);
  }
  return out;
}

/**
 * **أرقام الحذف والاسترجاع، مش أعداده بس** (٢٠ ديسمبر ٢٠٢٦).
 *
 * بوابة «حذف بياناتي» كانت بتقارن عدد الصفوف: ملف فيه نفس عدد الفواتير بمبالغ مختلفة — أو أرصدة
 * افتتاحية مصفّرة — بيعدّي، والحذف مفيش رجوع فيه. الدالة دي بتقارن مجاميع أعمدة الفلوس اللي في
 * الملف باللي على القاعدة (من `delete_my_data_money`).
 *
 * `null` (السؤال ما اتسألش: الدالة مش متنفذة أو القراءة فشلت) ⇒ مفيش اتهام ومفيش تطمين: القايمة فاضية
 * والشاشة بتقول إن التحقق بالأرقام مش متاح.
 */
export function moneyMismatches(file: object, server: Map<string, number> | null): string[] {
  if (!server || server.size === 0) return [];
  const mine = backupNumbers(file).money;
  const bad: string[] = [];
  // **القاعدة هي المرجع، مش الملف.** المقارنة على المفاتيح اللي القاعدة رجّعتها بس: الملف فيه أعمدة
  // فلوس لجداول مش داخلة في دالة الحذف (`cheques.amount` مثلاً) — مقارنتها بصفر كانت هتوقف الحذف
  // على أي حساب فيه شيكات، وهي مش داخلة في الفحص أصلاً (٢٠ ديسمبر ٢٠٢٦).
  for (const [key, value] of server) {
    const a = Number(mine[key] ?? 0);
    const b = Number(value ?? 0);
    if (Math.abs(a - b) > 0.004) bad.push(`${key}: الملف ${a} / الحساب ${b}`);
  }
  return bad.sort();
}

