/**
 * **العميل على الفاتورة: مين بيتكتب ومتى** (٢٠ ديسمبر ٢٠٢٦).
 *
 * حاجتين اتقاسوا على الشاشة:
 *
 * ١) **شاشة المرتجع بتقرا الفاتورة الأصلية بعد أول رسم.** `partyId`/`partyName` بيتقرا من
 *    `source` جوه مُهيّئ `useState` بس (بيشتغل مرة واحدة)، والـ`useQuery` بترجع `undefined` في أول
 *    رسم — فلو الفاتورة الأصلية مش في كاش الجهاز، العميل يفضل فاضي والحقلين ما يتزامنوش أبدًا.
 *
 * ٢) **اسم مكتوب بإيد مش عميل.** خانة الاسم بتحط `party_id` بس لو النص مطابق حرفيًا لاسم طرف
 *    موجود؛ أي كتابة بإيد ⇒ الفاتورة الآجلة بتتحفظ **بلا حساب** والفلوس بتختفي من كشف العميل.
 */

export type PartyLike = { id: string; name: string };

/**
 * العميل اللي بيتحط في الحقلين لما الفاتورة الأصلية توصل — أو `null` لو المستخدم سبق واختار.
 *
 * **ما بيدهسش اختيار المستخدم:** لو فيه `partyId` أو اسم مكتوب، بيرجع `null` ومش بيلمس حاجة.
 * الاختيار بإيده أهم من أي حاجة الشاشة عايزة تكمّلها.
 */
export function syncPartyFromSource(args: {
  partyId: string | null;
  partyName: string;
  source: { party_id?: string | null; party_name?: string | null } | null | undefined;
}): { partyId: string; partyName: string } | null {
  if (!args.source) return null;
  // المستخدم اختار أو كتب: الحقلين ملكه، مفيش مزامنة.
  if (args.partyId || args.partyName.trim()) return null;
  const id = args.source.party_id ?? null;
  const name = (args.source.party_name ?? "").trim();
  if (!id && !name) return null;
  return { partyId: id ?? "", partyName: name };
}

export type SaveParty =
  /** معرّف جاهز (اختيار من القايمة أو مزامنة). */
  | { kind: "ok"; id: string }
  /** اسم مش في القايمة: لازم يتضاف عميل/مورد قبل الحفظ. */
  | { kind: "missing" }
  /** مفيش اسم خالص: الشاشة بتقول «اكتب اسم العميل أولاً». */
  | { kind: "empty" };

/**
 * مين هيتكتب في `party_id` عند الحفظ.
 *
 * القاعدة: **مستند آجل بلا حساب ممنوع.** لو الاسم مطابق لطرف موجود، ناخده؛ لو مش موجود، الحفظ
 * بيقف وبيطلب إضافته. قبل كده كان بيتحفظ بـ`party_id: null` والاسم بس، والفلوس تختفي من كشفه.
 */
/**
 * **الفاتورة من غير طرف = «بيع سريع بدون عميل»** (٢٧٥ و٢٧٨، ٢٣ ديسمبر ٢٠٢٦).
 *
 * القاعدة كانت متكررة في كل شاشة لوحدها: الإنشاء بيعرفها، والتعديل والمرتجع لأ — فالاتنين كانوا
 * بيرفضوا يحفظوا فاتورة كاشير ويطلبوا اسم عميل. المكان الوحيد اللي بيعرّف «كاشير» هو الدالة دي،
 * و`resolveSaveParty` بتعدّي `noParty` من غير اسم — فالقاعدة واحدة من أول الشاشة لآخرها.
 */
export function isCashierInvoice(inv: { party_id?: string | null; party_name?: string | null } | null | undefined): boolean {
  return !!inv && !inv.party_id && !String(inv.party_name ?? "").trim();
}

export function resolveSaveParty(args: {
  noParty: boolean;
  partyId: string | null;
  name: string;
  parties: ReadonlyArray<PartyLike>;
}): SaveParty {
  const name = args.name.trim();
  if (args.noParty) return { kind: "ok", id: args.partyId ?? "" };
  if (args.partyId) return { kind: "ok", id: args.partyId };
  if (!name) return { kind: "empty" };
  const match = args.parties.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
  if (match) return { kind: "ok", id: match.id };
  return { kind: "missing" };
}
