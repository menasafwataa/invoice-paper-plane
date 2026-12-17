import type { Invoice, InvoiceItem } from "./types";

/**
 * فواتير ممكن تكون هي هي، اتسجلت مرتين.
 *
 * مينا (١٧ ديسمبر): «ممكن برده تكون نفس الفاتورة أنا عملتها تاني عشان ما سمعتش معايا أو فيها مشكلة».
 * ده بيحصل لما تعديل يفشل وهو فاكر إن الفاتورة ما اتحفظتش، فيعملها من جديد — والنتيجة فاتورتين
 * لنفس العميل بنفس المبلغ، **والحساب بيتضاعف**. ده فلوس ناس، مش شاشة.
 *
 * القاعدة (قرار مينا): نفس الطرف + نفس الإجمالي + وقت قريب = مشتبهة. وأي اختلاف في الأصناف أو في
 * المبلغ = **مش مكررة**. والفحص ده قراءة بس: بيعرض ومش بيحذف حاجة لوحده.
 */
export interface DuplicatePair {
  /** الفاتورة الأقدم — اللي المفروض تفضل. */
  keep: Invoice;
  /** الفاتورة الأحدث — اللي غالبًا اتكررت بالغلط. */
  suspect: Invoice;
  /** الفرق بالدقايق بين الاتنين. */
  gapMinutes: number;
  /**
   * نفس البنود بالظبط (الصنف والكمية والسعر)؟ `null` لما واحدة منهم من غير بنود على الجهاز —
   * ساعتها ما نقدرش نحكم، والصف بيقول «مش متأكد».
   */
  sameItems: boolean | null;
  /** نفس النوع (نقدي/آجل)؟ النوع **مش** شرط في المطابقة — مينا (١٧ ديسمبر): «ممكن يكون متكرر بس آجل ودي نقدي». */
  sameKind: boolean;
}

/** بصمة بنود الفاتورة: الصنف + الكمية + السعر، مرتبة، عشان الترتيب ما يفرقش. */
export function lineSignature(items: InvoiceItem[] | null | undefined): string {
  return (items ?? [])
    .map((it) => `${it.product_id ?? it.product_name ?? ""}|${Number(it.qty) || 0}|${Number(it.price) || 0}`)
    .sort()
    .join("~");
}

const cents = (n: number) => Math.round((Number(n) || 0) * 100);

/**
 * أزواج الفواتير المشتبهة.
 *
 * `windowMinutes` = أقصى فرق وقت بين فاتورتين ممكن يكونوا نفس الفاتورة (افتراضي ٣ ساعات: نفس اليوم
 * أو فرق دقايق، زي ما مينا وصف). الفواتير في يومين مختلفين ما بتتقارنش.
 */
export function findDuplicatePairs(invoices: Invoice[], windowMinutes = 180): DuplicatePair[] {
  const groups = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    if (!inv || !inv.created_at) continue;
    // المطابقة على: نفس الطرف + نفس المبلغ بالقرش. **النوع مش داخل** — نقدي وآجل لنفس العميل بنفس
    // المبلغ هو أشهر شكل للتكرار (مينا، ١٧ ديسمبر).
    const party = inv.party_id ?? `name:${(inv.party_name ?? "").trim()}`;
    const key = `${party}|${cents(Number(inv.total))}`;
    const list = groups.get(key);
    if (list) list.push(inv);
    else groups.set(key, [inv]);
  }

  const out: DuplicatePair[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const keep = sorted[i]!;
        const suspect = sorted[j]!;
        const gap = Math.abs(new Date(suspect.created_at).getTime() - new Date(keep.created_at).getTime()) / 60_000;
        if (!Number.isFinite(gap) || gap > windowMinutes) continue;
        const a = lineSignature(keep.invoice_items);
        const b = lineSignature(suspect.invoice_items);
        // بنود مختلفة ما بتشيلش الزوج: بتخلّيه «مش متأكد» بدل «مكرر». واحدة من غير بنود = ما نقدرش نحكم.
        const sameItems = !a || !b ? null : a === b;
        out.push({
          keep,
          suspect,
          gapMinutes: Math.round(gap),
          sameItems,
          sameKind: keep.invoice_type === suspect.invoice_type,
        });
      }
    }
  }
  return out.sort((x, y) => x.gapMinutes - y.gapMinutes);
}

/** «مكررة» لما كل حاجة متطابقة، و«مش متأكد» لما فيه اختلاف في الأصناف أو مفيش بنود للمقارنة. */
export function duplicateConfidence(pair: DuplicatePair): "likely" | "unsure" {
  return pair.sameItems === true ? "likely" : "unsure";
}

/** جملة واحدة تقول لمينا إيه اللي بيجمّع الفاتورتين، وفرق الوقت بينهم. */
export function duplicateDetail(pair: DuplicatePair): string {
  const amount = Number(pair.suspect.total) || 0;
  const gap =
    pair.gapMinutes < 1
      ? "في نفس الدقيقة"
      : pair.gapMinutes < 60
        ? `فرق ${pair.gapMinutes} دقيقة`
        : `فرق ${Math.floor(pair.gapMinutes / 60)} ساعة و${pair.gapMinutes % 60} دقيقة`;
  const items =
    pair.sameItems === true
      ? "ونفس الأصناف بالظبط"
      : pair.sameItems === null
        ? "ومفيش بنود على الجهاز للمقارنة"
        : "والأصناف مختلفة";
  const kind = pair.sameKind ? "" : " — واحدة نقدي والتانية آجل";
  return `نفس العميل ونفس المبلغ (${amount.toLocaleString("en-US")}) ${gap}${kind}، ${items}.`;
}
