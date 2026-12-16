import type { Invoice } from "./types";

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
