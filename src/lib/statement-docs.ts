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
  for (const row of companyRows ?? []) {
    if (!row || !row.id || row.party_id !== partyId) continue;
    byId.set(row.id, row);
  }
  for (const row of ownOrCompany) {
    // فلتر الطرف جوه اللوب: الكولر بيفلتر بعدها، فأي شاشة تانية كانت هتجيب سندات كل العملاء في كشف
    // عميل واحد.
    if (!row || !row.id || row.party_id !== partyId) continue;
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}
