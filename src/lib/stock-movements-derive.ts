/**
 * **حركات المخزون المشتقة من المستندات** (٢٣ ديسمبر ٢٠٢٦، واتحادها ٢٤ ديسمبر).
 *
 * مفيش جدول حركات مكتوب على الجهاز: الحركة بتتشتق من بنود الفواتير. التصدير بيكتبها صراحة في الملف،
 * والاستعادة بتحتاجها لو الملف قديم ومفيهوش الجدول — من غيرها شاشة الحركة تقول «مفيش حركات» والمخزون
 * يفضل بالرقم المخزّن بس.
 */
export interface DerivedMovement {
  id: string;
  product_id: string;
  qty: number;
  kind: "invoice";
  reference: string | null;
  created_at: string;
}

type InvoiceLike = Record<string, unknown> & { id?: string | null };
type ItemLike = Record<string, unknown> & { invoice_id?: string | null; product_id?: string | null };

const signOf = (type: string) => (type === "purchase" || type === "sale_return" ? 1 : -1);

export function deriveInvoiceMovements(invoices: InvoiceLike[], items?: ItemLike[]): DerivedMovement[] {
  const byInvoice = new Map<string, ItemLike[]>();
  if (items) {
    for (const it of items) {
      const invId = String(it?.invoice_id ?? "");
      if (!invId) continue;
      const list = byInvoice.get(invId);
      if (list) list.push(it);
      else byInvoice.set(invId, [it]);
    }
  }
  const out: DerivedMovement[] = [];
  for (const inv of invoices) {
    const id = String(inv?.id ?? "");
    if (!id) continue;
    const sign = signOf(String(inv["invoice_type"] ?? ""));
    const rows = items
      ? (byInvoice.get(id) ?? [])
      : Array.isArray(inv["invoice_items"])
        ? (inv["invoice_items"] as ItemLike[])
        : [];
    /**
     * **الصنف اللي في سطرين في نفس الفاتورة = حركة واحدة** (٢٩ ديسمبر ٢٠٢٦).
     *
     * المعرّف `inv:<الفاتورة>:<الصنف>`، فلو الصنف اتكتب مرتين (٢ كرتونة + ٣ علب) الاتنين بياخدوا
     * **نفس المعرّف** — والكتابة بتقع على صف واحد، فحركة السطر التاني بتضيع في الاستعادة والرصيد
     * بعدها غلط. `movementsForInvoice` في `stock-ledger.ts` بتجمّعهم من زمان؛ دي كانت لسه بتطلع
     * سطر لكل بند. التجمع هنا **قبل** الإشارة، فالاتنين بنفس الأثر بالوحدة الأساسية.
     */
    const byProduct = new Map<string, number>();
    for (const it of rows) {
      const pid = String(it?.["product_id"] ?? "");
      const qty = Number(it?.["qty"]) || 0;
      if (!pid || !qty) continue;
      const base = qty * (Number(it?.["unit_factor"]) || 1);
      byProduct.set(pid, (byProduct.get(pid) ?? 0) + base);
    }
    for (const [pid, base] of byProduct) {
      if (!base) continue;
      out.push({
        id: `inv:${id}:${pid}`,
        product_id: pid,
        qty: sign * base,
        kind: "invoice",
        reference: (inv["number"] as string | null) ?? null,
        created_at: String(inv["created_at"] ?? new Date().toISOString()),
      });
    }
  }
  return out;
}

/**
 * **حركة من الطابور لملف النسخة — بأعمدتها** (٢٩ ديسمبر ٢٠٢٦).
 *
 * التصدير كان بيبني صف الحركة من `args.payload`، والحركة بتتحفظ في الطابور **بأعمدتها في `args`
 * مباشرة** (`writeOrQueue({ op: "stock_movement", args: row })`). فكل حركة لسه في الطابور كانت
 * تتكتب في الملف **معرّف وتاريخ بس** — بلا صنف ولا كمية ولا نوع. ودي بالحرف هي الـ٣٥١ صف الفاضي
 * اللي في جدول الحركات عند مينا (٢٤ ديسمبر ١٦:٤٣–١٨:١٤)، واللي بيمنع اشتقاق حركات الفواتير بعدها.
 *
 * الصف الفاضي ما يتكتبش خالص: الحركة لازم تقول صنف + نوع + كمية.
 */
export function movementRowFromQueue(
  args: Record<string, unknown> | null | undefined,
  clientId: string,
  createdAt: number,
): Record<string, unknown> | null {
  const a = (args ?? {}) as Record<string, unknown>;
  const payload = (a["payload"] as Record<string, unknown> | undefined) ?? a;
  const productId = String(payload["product_id"] ?? "");
  const kind = String(payload["kind"] ?? "");
  const numeric = (v: unknown) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
  const hasQty =
    numeric(payload["qty_before"]) || numeric(payload["qty_after"]) || numeric(payload["delta"]) || numeric(payload["qty"]);
  if (!productId || !kind || !hasQty) return null;
  const id = String((a["id"] as string | undefined) ?? clientId ?? "");
  if (!id) return null;
  return { ...payload, id, created_at: new Date(createdAt).toISOString() };
}

/** الصف اللي بيقول أي صنف وإيه اللي اتغيّر — أي حاجة غير كده صف فاضي مش حركة. */
export function isRealMovementRow(row: Record<string, unknown> | null | undefined): boolean {
  if (!row) return false;
  const product = String(row["product_id"] ?? "");
  const kind = String(row["kind"] ?? "");
  if (!product || !kind) return false;
  const numeric = (v: unknown) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
  return numeric(row["qty"]) || numeric(row["qty_before"]) || numeric(row["qty_after"]) || numeric(row["delta"]);
}

/**
 * **هل الملف محتاج حركات الفواتير المشتقة؟** (٢٩ ديسمبر ٢٠٢٦)
 *
 * الاشتقاق كان بيتشغّل **بس** لو جدول الحركات فاضي خالص. عند مينا فيه ٣٥٣ حركة جرد (و٣٥١ صف فاضي)،
 * فالجدول مش فاضي ⇒ الاشتقاق ما بيشتغلش أبدًا ⇒ ملفه مفيهوش **ولا حركة بيع ولا شراء ولا مرتجع ولا
 * تحويل**. أي جهاز بيستعيد منه مش قادر يبني رصيد من الحركات، أبدًا.
 *
 * القاعدة الجديدة: اشتق لو مفيش حركة **غير الجرد** (الجرد عنده وقته ورقمه، والفواتير بتشتق).
 */
export function needsDerivedMovements(rows: Array<Record<string, unknown>> | null | undefined): boolean {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => {
    const kind = String((r as { kind?: unknown } | null)?.kind ?? "");
    return kind !== "" && kind !== "count";
  });
}
