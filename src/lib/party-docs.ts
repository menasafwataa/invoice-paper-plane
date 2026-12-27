/**
 * **حارس حذف الطرف: عميل أو مورد عليه فواتير/سندات ما بيتحذفش** (مينا، ١٨ ديسمبر ٢٠٢٦).
 *
 * مديونية ١٩٥٠ بقت ٩٥٠ بعد ما اتحذف عميل: الطرف اتشال ومستنداته فضلت بلا صاحب. القاعدة اللي
 * بيشتغل عليها البرنامج: التاريخ المالي ما بيتشالش — الطرف اللي مش شغال معاه بيتوقف.
 *
 * **المشكلة اللي الملف ده بيقفلها** (٢٧ ديسمبر ٢٠٢٦): الفحص كان في الشاشة على كاش الاستعلامات
 * (`qc.getQueryData(invoicesQuery()…)`) بمفتاح واحد (`p.id`). والبرنامج نفسه بيعتبر الطرف مجموعة
 * مفاتيح: المستند بيتكتب بـ`clientId` وقت الإنشاء، والتعديل بيمشي على `args.id`، والقايمة بتحتفظ
 * بالاتنين (`readAll` في `read-all.ts` و`balancesOfParties` بيربطوهم ببعض). فأي طرف مستنداته
 * متسجّلة بمفتاح تاني كان بيعدّي الحارس، والفواتير تفضل بلا صاحب. والكاش نفسه ممكن يكون فاضي
 * (شاشة لسه ما نزّلتش الفواتير) — و«فاضي» مش «مفيش مستندات».
 *
 * الحارس هنا دالة نقية: بتاخد كل مفاتيح الطرف وكل المستندات اللي على الجهاز، وبترجّع العدد.
 */
export const PARTY_HAS_DOCUMENTS = "PARTY_HAS_DOCUMENTS";

export type PartyLike = {
  id?: string | null;
  clientId?: string | null;
  qid?: string | null;
};

export type PartyDocument = {
  party_id?: string | null;
  customer_id?: string | null;
};

export type PartyDocuments = {
  invoices?: readonly PartyDocument[] | null;
  payments?: readonly PartyDocument[] | null;
  cheques?: readonly PartyDocument[] | null;
};

/** كل المفاتيح اللي ممكن مستند يشاور على الطرف بيها (من غير تكرار ومن غير فراغ). */
export function partyKeys(party: PartyLike | string): string[] {
  const raw = typeof party === "string" ? [party] : [party.id, party.clientId, party.qid];
  const keys = raw.map((k) => String(k ?? "").trim()).filter((k) => k.length > 0);
  return [...new Set(keys)];
}

/** عدد المستندات اللي بتشاور على أي مفتاح من مفاتيح الطرف. */
export function partyDocumentCount(keys: readonly string[], docs: PartyDocuments): number {
  if (keys.length === 0) return 0;
  const set = new Set(keys);
  const hit = (row: PartyDocument) =>
    (row?.party_id != null && set.has(String(row.party_id))) ||
    (row?.customer_id != null && set.has(String(row.customer_id)));
  const count = (rows?: readonly PartyDocument[] | null) => (Array.isArray(rows) ? rows.filter(hit).length : 0);
  return count(docs.invoices) + count(docs.payments) + count(docs.cheques);
}

/** عليه مستند؟ */
export function partyHasDocuments(party: PartyLike | string, docs: PartyDocuments): boolean {
  return partyDocumentCount(partyKeys(party), docs) > 0;
}

/**
 * رفض الحذف: نفس كود الخطأ اللي بيرجعه trigger القاعدة (`PARTY_HAS_DOCUMENTS`)، فالواجهة بتتعامل
 * مع الاتنين بنفس الرسالة — سواء الرفض جاي من الشاشة أو من الطابور.
 */
export class PartyHasDocumentsError extends Error {
  readonly partyId: string;
  constructor(partyId: string) {
    super(PARTY_HAS_DOCUMENTS);
    this.name = "PartyHasDocumentsError";
    this.partyId = partyId;
  }
}
