import { balanceFromMap, partyBalanceMap } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **مرجع التست، مش مصدر في البرنامج** (٢٨ ديسمبر ٢٠٢٦).
 *
 * `partyBalance` اتشالت من `accounting.ts` لأنها كانت نسخة تالتة من نفس الحساب ومش موصولة بأي شاشة.
 * تسع ملفات تست لسه بتستوردها، فكانت بتفشل في بوابة `tsc` («has no exported member named
 * 'partyBalance'»). الحساب هنا هو نفسه اللي الشاشات بتستعمله — `balanceFromMap` على
 * `partyBalanceMap` — فالتستات بتقيس السلوك الحالي مش نسخة قديمة منه.
 */
export const partyBalance = (
  partyId: string,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: "customer" | "supplier",
): number => balanceFromMap(partyBalanceMap(invoices, payments), partyType, partyId, opening);
