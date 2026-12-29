import { readOfflineEntry } from "./offline-cache";
import {
  adjustmentMovement,
  appendMovements,
  balanceFromMovements,
  openingMovement,
  readMovements,
  type StoredMovement,
} from "./stock-ledger-store";
import { round3 } from "./stock-ledger";
import type { Product } from "./types";

/**
 * **ترحيل سجل حركات المخزون — مرة واحدة على الجهاز** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد ٢:٠٨ ص).
 *
 * المقيس على نسخة مينا: `stock_movements` = ٧٠٤ صف، **صفر منهم من فاتورة**، والصافي +٤٠٬٨٥١ وحدة
 * قصاد **٤٤٤** على الرف. الفواتير المسجّلة مش بتغطي كل اللي بيخرج من الرف (بيع تجزئة مش مسجّل،
 * تالف، فروق وزن)، فمجموع الحركات **مستحيل** يساوي المخزّن تاريخيًا.
 *
 * القاعدة اللي اتقررت:
 *
 *   ١. **الافتتاحي = الرقم المخزّن الحالي**، بتاريخ الترحيل. مفيش رقم معروض بيتغيّر.
 *   ٢. **حركة تسوية = سالب مجموع الحركات الموجودة** — ظاهرة بسببها في كشف حركة الصنف، مش مدفونة.
 *   ٣. المجموع بعد الترحيل = المخزّن بالحرف، لكل صنف.
 *   ٤. **المفاتيح ثابتة** (`opening:migration-1:<id>` · `adjustment:pre-ledger-1:<id>`)، فالترحيل لو
 *      اشتغل تاني ما بيضاعفش. والصفوف القديمة ما بتتلمسش.
 *
 * **مفيش صف بيتشال، ومفيش رقم صنف بيتغيّر**: الكتابة إضافة على السجل بس.
 */

export interface LedgerMigrationReport {
  products: number;
  openingWritten: number;
  adjustmentsWritten: number;
  /** أصناف مجموعها بعد الترحيل مش مساوي للمخزّن — لازم تكون صفر. */
  mismatched: string[];
  /** أصناف رصيدها بعد الترحيل سالب — لازم تكون صفر. */
  negative: string[];
  saved: boolean;
}

export async function runStockLedgerMigration(uid: string, at = new Date().toISOString()): Promise<LedgerMigrationReport> {
  const empty: LedgerMigrationReport = { products: 0, openingWritten: 0, adjustmentsWritten: 0, mismatched: [], negative: [], saved: false };
  if (!uid) return empty;
  /**
   * **قايمة أصناف فاضية = قراءة ما تمّتش**، مش «مفيش أصناف»: الترحيل على قايمة فاضية بيكتب صفر
   * حركة ويقول خلص — والمرة الجاية الأصناف تكون نزلت ومحدش بيعمل لها افتتاحي.
   */
  const products = await readOfflineEntry<Product[]>("products", uid).catch(() => undefined);
  const list = (Array.isArray(products) ? products : []).filter((p) => p && typeof p.id === "string");
  if (list.length === 0) return empty;

  const before = await readMovements(uid);
  const have = new Set(before.map((r) => String(r?.id ?? "")));
  const sums = balanceFromMovements(before);
  const rows: StoredMovement[] = [];
  let openingWritten = 0;
  let adjustmentsWritten = 0;
  for (const p of list) {
    const stored = round3(Number(p.qty) || 0);
    const opening = openingMovement({ productId: p.id, opening: stored, at });
    if (!have.has(opening.id)) {
      rows.push(opening);
      openingWritten += 1;
    }
    const sum = round3(sums.get(p.id) ?? 0);
    if (sum !== 0) {
      const adjustment = adjustmentMovement({ productId: p.id, delta: -sum, at });
      if (!have.has(adjustment.id)) {
        rows.push(adjustment);
        adjustmentsWritten += 1;
      }
    }
  }
  const report: LedgerMigrationReport = { products: list.length, openingWritten, adjustmentsWritten, mismatched: [], negative: [], saved: true };
  if (rows.length > 0) {
    const appended = await appendMovements(uid, rows);
    report.saved = appended.saved;
  }
  // التحقق بعد الكتابة: كل صنف مجموع حركاته = مخزّنه، ومفيش رصيد سالب.
  const after = balanceFromMovements(await readMovements(uid));
  for (const p of list) {
    const stored = round3(Number(p.qty) || 0);
    const got = round3(after.get(p.id) ?? 0);
    if (Math.abs(got - stored) > 0.0005) report.mismatched.push(p.id);
    if (got < 0) report.negative.push(p.id);
  }
  return report;
}
