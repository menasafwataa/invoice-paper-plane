import type { Invoice, Payment } from "./types";

/**
 * مستندات كشف الحساب = نفس المستندات اللي قايمة العملاء بتقراها.
 *
 * كشف الحساب كان بيقرا **صفوف الطرف من السيرفر لوحدها** (`partyInvoicesQuery`)، والقايمة بتقرا
 * المستندات اللي على الجهاز (القايمة الكبيرة + اللي في الطابور). فأي مستند موجود على الجهاز ولسه
 * ما اترفعش كان بيتحسب في القايمة وما بيتحسبش في الكشف: عميل واحد طلع «رصيد للعميل (له): 105» في
 * القايمة و«المستحق على العميل 0» في كشفه (مينا، 16 ديسمبر 2026). رقمين لنفس العميل في شاشتين =
 * أسوأ عيب في البرنامج.
 *
 * الحل: الكشف ياخد الاتنين — صفوف الطرف من السيرفر **واللي على الجهاز** — بنفس الـid مرة واحدة،
 * وصف الجهاز هو اللي بيكسب عند التعارض لأنه هو اللي القايمة بتحسب منه.
 */
export function statementInvoicesFor(
  ownRows: Invoice[] | null | undefined,
  companyRows: Invoice[] | null | undefined,
  partyId: string,
): Invoice[] {
  const byId = new Map<string, Invoice>();
  for (const row of companyRows ?? []) {
    if (!row || !row.id || row.party_id !== partyId) continue;
    byId.set(row.id, row);
  }
  for (const row of ownRows ?? []) {
    if (!row || !row.id || row.party_id !== partyId) continue;
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/**
 * نفس الحكاية للسندات: صفوف الطرف من السيرفر **واللي على الجهاز**، بنفس الـid مرة واحدة.
 *
 * `paperPaymentsFor` بترجّع صفوف الطرف لو موجودة، وبتسيب القايمة الكبيرة. فسند موجود على الجهاز ومش
 * في صفوف الطرف كان بيغيب عن الكشف ويظهر في القايمة — نفس عيب الفواتير بالظبط. `null` معناها «مش
 * عارفين» (السندات مش متحمّلة) وبتفضل null.
 */
export function statementPaymentsFor(
  ownOrCompany: Payment[] | null,
  companyRows: Payment[] | null | undefined,
  partyId: string,
): Payment[] | null {
  if (ownOrCompany === null) return null;
  const byId = new Map<string, Payment>();
  /**
   * **النسخة الأحدث هي اللي تكسب** (٢٨ ديسمبر ٧٠٧٢، مراجعة البوابة: كشف سامي عبد الله ٦٧٨٬٨٣٤٫٠٠
   * والورق ١٢٤٬٤٦٢٫٣٦ لنفس السند). كان في **قاعدتين متعاكستين**: الكشف بيبدأ من القايمة العامة
   * ويضيف صفوف الطرف لو ناقصة (العامة تكسب)، والورق بالعكس (صفوف الطرف تكسب). لما النسختين
   * يختلفوا، نفس السند بيطلع برقمين. القاعدة دلوقتي واحدة في الاتنين: **الأحدث `updated_at`
   * بيكسب**، ومفيش «عامة» ولا «طرف» — المستند واحد.
   */
  const stamp = (row: Payment): number => {
    const raw = (row as { updated_at?: string | null; created_at?: string | null }).updated_at ?? (row as { created_at?: string | null }).created_at;
    const at = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(at) ? at : 0;
  };
  const keepNewest = (row: Payment) => {
    const seen = byId.get(row.id);
    if (!seen) {
      byId.set(row.id, row);
      return;
    }
    if (stamp(row) > stamp(seen)) byId.set(row.id, row);
  };
  for (const row of companyRows ?? []) {
    if (!row || !row.id || row.party_id !== partyId) continue;
    keepNewest(row);
  }
  for (const row of ownOrCompany) {
    // فلتر الطرف جوه اللوب: الكولر بيفلتر بعدها، فأي شاشة تانية كانت هتجيب سندات كل العملاء في كشف
    // عميل واحد.
    if (!row || !row.id || row.party_id !== partyId) continue;
    keepNewest(row);
  }
  return [...byId.values()];
}
