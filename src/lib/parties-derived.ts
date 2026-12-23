import type { Invoice, Party } from "./types";

/**
 * **الأطراف من المستندات اللي على الجهاز** (٢٣ ديسمبر ٢٠٢٦، ٢٩٩).
 *
 * البرنامج محلي: قايمة العملاء الرسمية ممكن تكون لسه ما نزلتش، والشاشات كانت بتقرا القايمة الفاضية
 * وتعرض «مفيش أسماء محفوظة على الجهاز بعد» — وفيه عميلين عليهم أرصدة في `/parties` (اللي بيعمل
 * الحساب ده بنفسه). الدالة دي هي نفس الحساب في مكان واحد: كل طرف له مستند على الجهاز.
 */
export function partyKindOfInvoice(type: string): "customer" | "supplier" | null {
  if (type === "purchase" || type === "purchase_return") return "supplier";
  if (type === "sale_return" || type === "cash_sale" || type === "credit_sale") return "customer";
  return null;
}

export function partiesFromInvoices(invoices: Invoice[], kind: "customer" | "supplier"): Party[] {
  const seen = new Set<string>();
  const out: Party[] = [];
  for (const inv of invoices) {
    if (partyKindOfInvoice(String(inv.invoice_type)) !== kind) continue;
    const name = (inv.party_name ?? "").trim().replace(/\s+/g, " ");
    const key = inv.party_id ? `id:${inv.party_id}` : name ? `n:${name}` : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: inv.party_id ?? `derived:${key}`,
      name: name || "—",
      phone: inv.party_phone ?? null,
      party_type: kind,
      opening_balance: 0,
      created_at: inv.created_at,
    } as unknown as Party);
  }
  return out;
}
