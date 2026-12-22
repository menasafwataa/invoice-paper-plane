/**
 * **سجل حركات المخزون على الجهاز** (٢٢ ديسمبر ٢٠٢٦، مينا: «رصيد المخزون = مجموع الحركات المسجلة»).
 *
 * `products.qty` كان بيتكتب عليه رقم صامت: الاستيراد دخّل صفر، وحفظ الفاتورة ما كتبش أي حركة، فأثر
 * الفواتير كان موجود وقت العرض بس (`applyPendingStock`) وبيختفي أول ما المستند يخرج من الطابور.
 *
 * القاعدة من هنا ورايح:
 * ١. كل تغيير رصيد = **حركة** لها صنف ووحدة ومعامل وأثر بالوحدة الأساسية ومستند وتاريخ.
 * ٢. الحركة بتتكتب **على الجهاز لحظة الحفظ**، ومفتاحها معرّف المستند — نفس المستند ما بيسجلش مرتين.
 * ٣. تعديل مستند = **عكس** حركته + حركة جديدة. مسح مستند = **عكس** حركته. مفيش حركة يتيمة.
 * ٤. الجرد بيتسجل عند الاعتماد بس، والفرق هو اللي بيتسجل.
 * ٥. الرصيد المعروض = **مجموع الحركات**، و`products.qty` يتصلّح منه لو اختلف.
 *
 * الدوال هنا حسابية بحتة: مفيش قراءة ولا كتابة. اللي بيكتب الحركات على الجهاز هو `stock-ledger.ts`.
 */
import type { InvoiceItem } from "./types";

export type StockDocKind = "invoice" | "stocktake" | "manual";

export interface StockMovementRow {
  /** ثابت ومشتق من المستند: نفس المستند ما بيسجلش حركتين. */
  id: string;
  productId: string;
  /** الوحدة اللي اتكتبت في المستند (كرتونة/علبة). */
  unit?: string | null;
  /** معامل الوحدة وقت الحركة — الحركة بتحمل معاملها، مش بتقراه من الصنف بعدين. */
  factor: number;
  /** الكمية زي ما هي في المستند. */
  qty: number;
  /** الأثر بالوحدة الأساسية = qty × factor × الإشارة. */
  baseDelta: number;
  docKind: StockDocKind;
  /** معرّف المستند على الجهاز (أو رقمه لو مفيش معرّف). */
  docId: string;
  /** رقم المستند اللي مينا يشوفه. */
  docNumber?: string | null;
  at: string;
  /** للعكس: الحركة اللي دي بتلغيها. */
  reverses?: string | null;
}

/** معرّف الحركة: المستند + الصنف + اتجاه الحركة. عكس حركة له معرّف مختلف عشان يتسجل. */
export function movementId(docKind: StockDocKind, docId: string, productId: string, direction: 1 | -1, seq = 0): string {
  return `${docKind}:${docId}:${productId}:${direction}:${seq}`;
}

/**
 * حركات فاتورة واحدة. شراء ومرتجع بيع بيزوّدوا، بيع ومرتجع شراء بينقصوا — نفس `stockSign`.
 * البنود اللي ليها نفس الصنف بتتجمع في حركة واحدة عشان السجل يبقى مقروء.
 */
export function movementsForInvoice(input: {
  docId: string;
  docNumber?: string | null;
  invoiceType: string | null | undefined;
  items: Array<Pick<InvoiceItem, "product_id" | "qty" | "unit" | "unit_factor">> | null | undefined;
  at: string;
  sign: 1 | -1;
  /** للعكس: معرّف الحركة الأصلية. */
  reverses?: string | null;
  seq?: number;
}): StockMovementRow[] {
  /**
   * كل سطر بأثره هو: كمية × معامل السطر. الصنف اللي بيتكتب بوحدتين مختلفتين في نفس الفاتورة
   * (٢ كرتونة + ٣ علب) ما ينفعش ياخد معامل واحد للكل — كان بيطلع ٦٠ بدل ٢٧.
   */
  const byProduct = new Map<string, { base: number; qty: number; factors: Set<number>; unit: string | null }>();
  for (const it of input.items ?? []) {
    if (!it?.product_id) continue;
    const qty = Number(it.qty) || 0;
    if (!qty) continue;
    const factor = Number(it.unit_factor) || 1;
    const at = byProduct.get(it.product_id) ?? { base: 0, qty: 0, factors: new Set<number>(), unit: (it.unit as string | null) ?? null };
    at.base += qty * factor;
    at.qty += qty;
    at.factors.add(factor);
    byProduct.set(it.product_id, at);
  }
  const seq = input.seq ?? 0;
  return [...byProduct.entries()].map(([productId, row]) => {
    const single = row.factors.size === 1 ? [...row.factors][0]! : null;
    return {
    id: movementId("invoice", input.docId, productId, input.sign, seq),
    productId,
    // وحدة واحدة في الفاتورة: الحركة بتفضل بوحدة المستند. أكتر من وحدة: بتتكتب بالوحدة الأساسية.
    unit: single === null ? null : row.unit,
    factor: single ?? 1,
    qty: single === null ? round3(row.base) : row.qty,
    baseDelta: round3(row.base * input.sign),
    docKind: "invoice" as const,
    docId: input.docId,
    docNumber: input.docNumber ?? null,
    at: input.at,
    reverses: input.reverses ?? null,
    };
  });
}

/** عكس حركة: نفس الأثر بالإشارة المعاكسة، ومعرّف جديد، ومشاور على الأصل. */
export function reversalOf(row: StockMovementRow, at: string, seq = 0): StockMovementRow {
  const sign = row.baseDelta >= 0 ? -1 : 1;
  return {
    ...row,
    id: movementId(row.docKind, row.docId, row.productId, sign as 1 | -1, seq),
    baseDelta: round3(-row.baseDelta),
    at,
    reverses: row.id,
  };
}

/** الرصيد = مجموع الحركات. الصنف اللي ملهاش حركة = صفر. */
export function balancesFromMovements(rows: StockMovementRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.productId, round3((out.get(r.productId) ?? 0) + r.baseDelta));
  return out;
}

/**
 * **الحركات هي الصح، والرقم المخزّن يتصلّح منها** — بس بعد ما الحركات تطابق.
 * الصنف اللي مجموع حركاته مش مطابق لآخر جرد معتمد بيتسجل في التقرير، وما بيتصلّحش لوحده.
 */
export interface ReconcileReport {
  productId: string;
  stored: number;
  computed: number;
  delta: number;
}

export function reconcileBalances(stored: Map<string, number>, computed: Map<string, number>): ReconcileReport[] {
  const ids = new Set([...stored.keys(), ...computed.keys()]);
  const out: ReconcileReport[] = [];
  for (const id of ids) {
    const a = round3(stored.get(id) ?? 0);
    const b = round3(computed.get(id) ?? 0);
    if (a === b) continue;
    out.push({ productId: id, stored: a, computed: b, delta: round3(b - a) });
  }
  return out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
}

export function round3(n: number): number {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}
