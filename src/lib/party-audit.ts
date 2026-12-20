import type { Invoice, Party } from "./types";

/**
 * **فواتير بلا طرف** (٢٠ ديسمبر ٢٠٢٦): مسار التعديل كان ممكن يحفظ فاتورة بـ`party_id = null` لو الفورم
 * اتبنى قبل ما الفاتورة توصل. الفحص ده بيعدّهم ويقول اللي ينفع يترجّع بثقة واللي ما ينفعش.
 *
 * **الفحص ما بيغيّرش أي حاجة.** الإصلاح قرار مينا، وقاعدة البرنامج إن مستند محفوظ ما يتغيّرش من غير
 * موافقته — فالتقرير بس، وبعده يتقال له بالأرقام.
 */
export interface PartyAuditRow {
  id: string;
  number: string | null;
  partyName: string;
  /** عدد الأطراف اللي اسمهم يطابق الاسم ده. واحد = ينفع يترجّع بثقة. */
  candidates: number;
  partyId: string | null;
}

export interface PartyAudit {
  /** فواتير ليها اسم طرف ومفيش party_id. */
  missing: PartyAuditRow[];
  /** منها اللي الاسم بيطابق طرف واحد بس. */
  repairable: PartyAuditRow[];
  /** اللي الاسم بيطابق أكتر من طرف، أو مفيش تطابق: مش بنلمسها. */
  ambiguous: PartyAuditRow[];
  /** فواتير من غير طرف ولا اسم — دي «نقدي» بطبيعتها، مش عيب. */
  cashLike: number;
}

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

export function auditInvoicesWithoutParty(invoices: Invoice[], parties: Party[]): PartyAudit {
  const byName = new Map<string, Party[]>();
  for (const p of parties) {
    const key = norm(p.name);
    if (!key) continue;
    const list = byName.get(key) ?? [];
    list.push(p);
    byName.set(key, list);
  }
  const missing: PartyAuditRow[] = [];
  let cashLike = 0;
  for (const inv of invoices) {
    if (inv.party_id) continue;
    const name = norm(inv.party_name);
    if (!name) {
      cashLike += 1;
      continue;
    }
    const matches = byName.get(name) ?? [];
    missing.push({
      id: inv.id,
      number: inv.number ?? null,
      partyName: name,
      candidates: matches.length,
      partyId: matches.length === 1 ? matches[0]!.id : null,
    });
  }
  return {
    missing,
    repairable: missing.filter((m) => m.candidates === 1),
    ambiguous: missing.filter((m) => m.candidates !== 1),
    cashLike,
  };
}

/** سطر واحد للعرض/التشخيص: «٣ من ١٠٧٣٢ — ٢ ينفع يترجعوا، ١ محتاج مراجعة». */
export function partyAuditLine(audit: PartyAudit, total: number): string {
  if (audit.missing.length === 0) return `0 / ${total}`;
  return `${audit.missing.length} / ${total} · ${audit.repairable.length} ينفع يترجع · ${audit.ambiguous.length} محتاج مراجعة`;
}
