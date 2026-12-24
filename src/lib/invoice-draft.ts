import type { InvoiceItem } from "./types";
import type { DraftPart } from "./paid-parts";

/**
 * An edit that has not been saved yet, kept on the device under the invoice it belongs to.
 *
 * The edit form is plain React state, so the moment its screen unmounts everything he typed is
 * gone — the back arrow, the Android back gesture and any in-app link all did it without a word.
 * This is the copy that outlives the screen: written as he types, read back when the same invoice
 * is opened again, and cleared when the edit is saved or when he says he does not want it.
 *
 * On the device only, like the rest of the app: localStorage, no server, no connection needed.
 * Keyed by the invoice id, which is a uuid, so two accounts on one phone cannot land on each
 * other's draft.
 */
export interface InvoiceDraft {
  version: 1;
  invoiceId: string;
  /**
   * **نوع الفاتورة** (٢١ ديسمبر ٢٠٢٦، مينا: مسودة فاتورة شراء رجعت فاتورة بيع). النوع كان بيتقرا من
   * رابط الشاشة بس (`?type=purchase`)، والمسودة ما كانتش بتحفظه — فمسودة شراء كانت بترجع بيع،
   * والفلوس تتحسب على العميل بدل المورد. من غيره المسودة مش مسودة.
   */
  invoiceType?: string | null;
  /** When it was written, so a stale draft can say so if that is ever wanted. */
  savedAt: number;
  items: InvoiceItem[];
  partyName: string;
  partyId: string | null;
  saleKind: string;
  purchaseKind: string;
  method: string;
  discount: number;
  discountPct: boolean;
  extras: Array<{ name: string; amount: number }>;
  paid: number;
  paidSplit: DraftPart[];
  notes: string;
  invDate: string;
  warehouseId: string;
  noParty: boolean;
}

const KEY = (invoiceId: string) => `invoice-draft-v1:${invoiceId}`;

/** The draft for this invoice, or null when there is none or it cannot be read. */
export function readInvoiceDraft(invoiceId: string): InvoiceDraft | null {
  if (!invoiceId) return null;
  try {
    const raw = localStorage.getItem(KEY(invoiceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const d = parsed as Partial<InvoiceDraft>;
    // A draft from another invoice, another version of this format, or half written: not a draft.
    if (d.version !== 1 || d.invoiceId !== invoiceId) return null;
    if (!Array.isArray(d.items)) return null;
    return {
      version: 1,
      invoiceId,
      invoiceType: typeof d.invoiceType === "string" ? d.invoiceType : null,
      savedAt: Number(d.savedAt) || 0,
      items: d.items as InvoiceItem[],
      partyName: typeof d.partyName === "string" ? d.partyName : "",
      partyId: typeof d.partyId === "string" ? d.partyId : null,
      saleKind: d.saleKind === "credit" ? "credit" : "cash",
      purchaseKind: d.purchaseKind === "credit" ? "credit" : "cash",
      method: typeof d.method === "string" ? d.method : "cash",
      discount: Number(d.discount) || 0,
      discountPct: d.discountPct === true,
      extras: Array.isArray(d.extras)
        ? d.extras
            .filter((e): e is { name: string; amount: number } => !!e && typeof e === "object")
            .map((e) => ({ name: String(e.name ?? ""), amount: Number(e.amount) || 0 }))
        : [],
      paid: Number(d.paid) || 0,
      paidSplit: Array.isArray(d.paidSplit) ? (d.paidSplit as DraftPart[]) : [],
      notes: typeof d.notes === "string" ? d.notes : "",
      invDate: typeof d.invDate === "string" ? d.invDate : "",
      warehouseId: typeof d.warehouseId === "string" ? d.warehouseId : "",
      noParty: d.noParty === true,
    };
  } catch {
    return null;
  }
}

/** Keeps the edit on the device. Returns false when the device refuses to store it. */
export function writeInvoiceDraft(draft: InvoiceDraft): boolean {
  try {
    localStorage.setItem(KEY(draft.invoiceId), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

/**
 * المفتاح اللي الفاتورة الجديدة بتستخدمه قبل ما يبقى لها معرّف (٢٠ ديسمبر ٢٠٢٦).
 *
 * المسودة كانت للتعديل بس، لأن مفتاحها معرّف الفاتورة — والجديدة ملهاش معرّف. يعني الفاتورة اللي
 * بيكتبها مندوب وتليفونه قتل البرنامج في نصّها كانت تروح خالص، بينما فاتورة بيعدّلها بتنجو. مفتاح
 * واحد لكل شركة وفرع، ومسودة واحدة: مندوب بيفتح فاتورتين في نفس الوقت حالة نادرة، والسؤال قبل
 * الاسترجاع بيغطيها (قرار ٢٠ ديسمبر ٢٠٢٦).
 */
export const newInvoiceDraftKey = (companyId: string | null, branchId: string | null): string =>
  `new:${companyId || "none"}:${branchId || "none"}`;

/** نصف يوم: مسودة أقدم من كده استرجاعها بيبقى مفاجأة مش مساعدة. */
export const NEW_DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** مسودة فاتورة جديدة، أو `null` لو مفيش ولا فاتت الـ١٢ ساعة. */
export function readNewInvoiceDraft(key: string, now: number = Date.now()): InvoiceDraft | null {
  const draft = readInvoiceDraft(key);
  if (!draft) return null;
  if (!draft.savedAt || now - draft.savedAt > NEW_DRAFT_MAX_AGE_MS) return null;
  return draft;
}

export function clearInvoiceDraft(invoiceId: string): void {
  if (!invoiceId) return;
  try {
    localStorage.removeItem(KEY(invoiceId));
  } catch {
    /* nothing to do: an unremovable draft is only a stale one, and it is read by id */
  }
}

export function hasInvoiceDraft(invoiceId: string): boolean {
  return readInvoiceDraft(invoiceId) !== null;
}

/**
 * **مسودة نوعها غير نوع الشاشة ما تترجعش** (٢١ ديسمبر ٢٠٢٦): مسودة شراء كانت بترجع على شاشة بيع
 * فبتتحول لبيع. القاعدة: لو المسودة شايلة نوع، لازم يطابق نوع الشاشة اللي هتترجع عليها؛ ولو مش
 * شايلة نوع (مسودة قديمة) بنقبلها زي الأول عشان ما نضيّعش شغل قديم.
 */
export function draftTypeMatches(draft: Pick<InvoiceDraft, "invoiceType">, screenType: string | null | undefined): boolean {
  const saved = draft?.invoiceType ?? null;
  const screen = screenType ?? "sale";
  /**
   * **مسودة بلا نوع = شاشة البيع بس** (٢٣ ديسمبر ٢٠٢٦): `return true` هنا كان معناه إن أي مسودة
   * قديمة بلا نوع بتتعرض على أي شاشة — فمسودة شراء رجعت كفاتورة بيع. المجهول بيتعامل معاملة
   * الافتراضي (بيع)، مش معاملة «ينفع في أي حاجة».
   */
  if (!saved) return screen === "sale";
  // «بيع» في الشاشة بيتفرّع لنقدي/آجل — والمسودة بتشيل النوع اللي الشاشة كتبته.
  if (screen === "sale") return saved === "sale" || saved === "cash_sale" || saved === "credit_sale";
  return saved === screen;
}

/**
 * **مسودة المستند اللي بيتعمّر لوحده** (٢٥ ديسمبر ٢٠٢٦، vc273).
 *
 * شاشة المرتجع/النسخ/التحويل بتتعمّر **من مستند تاني** مش بكتابة إيد، وبعد التعمير بتتعلّم «نضيفة»
 * (`cleanSnapshot = snapshot`). وشرط كتابة المسودة كان «الشاشة متغيّرة» بس — فمرتجع شراء ٤ بنود
 * كان بيتخرج منه وما بيتكتبش له مسودة، والشاشة ترجع فاضية في السكوت.
 *
 * القاعدة: **بنود موجودة + المستند جاي من مستند تاني ⇒ يتكتب له مسودة** حتى لو محدش غيّر حاجة.
 * شاشة فاضية ما بتكتبش مسودة (عشان ما نعرضش مسودة فاضية على المستخدم).
 */
export function shouldWriteDraft(input: {
  /** الشاشة اتغيّرت بإيد المستخدم. */
  dirty: boolean;
  /** المستند اتعمّر من مستند تاني (مرتجع، نسخ، عرض سعر، تحويل من طلبية). */
  seededFromSource: boolean;
  itemsCount: number;
  /**
   * الخط الأساسي («نضيف») اتسجّل. قبل كده ما كانتش بتتكتب مسودة خالص: المرتجع اللي بيتعمّر من
   * الأصل بيتخرج منه وما بيتكتبش حاجة ويرجع فاضي (٢٥ ديسمبر ٢٠٢٦، vc274).
   */
  baselineReady: boolean;
}): boolean {
  if (input.dirty) return true;
  // بنود جاية من مستند: تتكتب فورًا، مش تستنى تعديل.
  return input.seededFromSource && input.itemsCount > 0;
}
