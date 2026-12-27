import type { Party } from "./types";

/**
 * **مفتاح الطرف الواحد** (٢٧ ديسمبر ٢٠٢٦): نفس القاعدة اللي `balancesOfParties` بتمشي عليها، مكتوبة
 * مرة واحدة عشان القاعدة المحلية تحسب نفس الأرقام بالحرف.
 *
 * الفاتورة بتتكتب بمعرّف، وصف الطرف ممكن يكون شايل معرّف تاني (`clientId` أو `qid` بتاع عملية
 * الإنشاء). لما الاتنين يختلفوا، الافتتاحي بيقعد على مفتاح والمستندات على مفتاح، واللي بيظهر في
 * القايمة هو مفتاح المستندات — ٠. كل معرّف بيتحوّل لمعرّف الصف قبل الحساب.
 */
export function canonicalPartyMap(parties: readonly Party[]): Map<string, string> {
  const canonical = new Map<string, string>();
  for (const p of parties) {
    const row = p as { id?: string; clientId?: string; qid?: string };
    const id = String(row.id ?? "");
    if (!id) continue;
    for (const alias of [row.id, row.clientId, row.qid]) {
      const key = String(alias ?? "");
      if (key) canonical.set(key, id);
    }
  }
  return canonical;
}

/** مفتاح الطرف اللي بيتحسب عليه: المعرّف الأساسي لو الصف ليه بدائل، وإلا زي ما هو. */
export function canonicalPartyKey(canonical: Map<string, string>, partyId: string | null | undefined): string | null {
  if (!partyId) return null;
  return canonical.get(partyId) ?? partyId;
}

/**
 * نوع الطرف زي ما `devicePartyBalances` بيقسّمه: كل صف مش `supplier` بيتحسب عميل.
 * (القاعدة دي هي اللي كانت بتخلي الموردين المحفوظين يقعوا في سلة العملاء — ٢٤ ديسمبر ٢٠٢٦.)
 */
export function partySideOf(party: unknown): "customer" | "supplier" {
  return (party as { party_type?: string } | null | undefined)?.party_type === "supplier" ? "supplier" : "customer";
}

/**
 * **كل صف طرف بيقول نوعه** (نفس قاعدة `readAll("parties")`): العملاء والموردين بييجوا من مصفوفتين
 * منفصلتين في نسخة الجهاز، و`devicePartyBalances` بيقسّم بـ`party_type`. من غير الوسم ده، كل الموردين
 * بيقعوا في سلة العملاء (عيب ٢٦٦، ٢٤ ديسمبر ٢٠٢٦).
 *
 * بيرجّع صفوف **جديدة** (نسخة) عشان الصفوف الأصلية ما تتغيّرش.
 */
export function tagParties(customers: readonly Party[] = [], suppliers: readonly Party[] = []): Party[] {
  const tag = (rows: readonly Party[], fallback: "customer" | "supplier"): Party[] =>
    rows.map((row) => {
      const type = (row as { party_type?: string }).party_type;
      return type ? row : ({ ...row, party_type: fallback } as Party);
    });
  return [...tag(customers, "customer"), ...tag(suppliers, "supplier")];
}
