import { dayStart } from "./accounting";
import { normalizeArabicName } from "./arabic-name";

/**
 * **حساب شاشة الزيارات مرة واحدة، بحدود محسوبة مرة واحدة** (٢٩ ديسمبر ٢٩٢٦).
 *
 * قياس على حزمة ١٫٩.٤٤٧ الحقيقية: `visits` أطول مهمة **٨٠٥ مللي**، وأول محتوى ٢٥١٨ — أغزر شاشة في
 * البرنامج. السبب إن كل الحساب ده كان جوّه الرسم من غير `useMemo`، وفيه تلات حاجات بتتكرر لكل سطر:
 *
 *  ١. `inWindow` كانت بتنادي `dayStart(win.from)` و`dayStart(win.to)` **مع كل سطر**، و`dayStart`
 *     جوّاها `Intl` (غالية جدًا). ١٠٬٠٠٠ زيارة = ٢٠٬٠٠٠ نداء `Intl` في الرسمة الواحدة.
 *  ٢. `orphanVisits` كانت بتلف على **كل** العملاء لكل زيارة (`customers.some`).
 *  ٣. `visitCountOf` كانت بتلف على كل زيارات اليوم لكل سطر، وبتتنادى **مرتين** للسطر الواحد.
 *
 * هنا الحدود بتتحسب مرة، والعملاء بقوا `Set`، والعدد بقى `Map`. نفس الأرقام بالحرف.
 */
export type VisitsWindow = { from: string; to: string } | null;

type Customer = { id: string; name: string; phone?: string | null; active?: boolean | null };
type VisitRow = { id: string; customer_id: string | null; customer_name: string; visited_at: string };
type InvoiceRow = { invoice_type: string; party_id: string | null; created_at: string };

export type VisitsScreen = {
  today: VisitRow[];
  invoiceVisits: InvoiceRow[];
  visitedIds: Set<string>;
  remaining: Customer[];
  done: Customer[];
  orphanVisits: VisitRow[];
  visitedTotal: number;
  lastVisitById: Map<string, string>;
  visitCountById: Map<string, number>;
};

const isSale = (ty: string) => ty === "cash_sale" || ty === "credit_sale";

export function visitsScreenModel({
  visits,
  invoices,
  customers,
  win,
  search,
}: {
  visits: VisitRow[];
  invoices: InvoiceRow[];
  customers: Customer[];
  win: VisitsWindow;
  search: string;
}): VisitsScreen {
  // حدود الفترة بالقاهرة، مرة واحدة. `null` يعني «كل حاجة».
  const fromMs = win ? dayStart(win.from).getTime() : null;
  const toMs = win ? dayStart(win.to).getTime() + 86_400_000 - 1 : null;
  const inWindow = (iso: string): boolean => {
    if (fromMs === null || toMs === null) return true;
    const t = new Date(iso).getTime();
    return t >= fromMs && t <= toMs;
  };

  const today: VisitRow[] = [];
  for (const v of visits) if (inWindow(v.visited_at)) today.push(v);

  const invoiceVisits: InvoiceRow[] = [];
  for (const i of invoices) if (isSale(i.invoice_type) && i.party_id && inWindow(i.created_at)) invoiceVisits.push(i);

  const visitedIds = new Set<string>();
  const lastVisitById = new Map<string, string>();
  const visitCountById = new Map<string, number>();
  const note = (id: string | null | undefined, when: string) => {
    if (!id) return;
    visitedIds.add(id);
    const cur = lastVisitById.get(id);
    if (!cur || when > cur) lastVisitById.set(id, when);
    visitCountById.set(id, (visitCountById.get(id) ?? 0) + 1);
  };
  for (const v of today) note(v.customer_id, v.visited_at);
  for (const i of invoiceVisits) note(i.party_id, i.created_at);

  const s = search.trim().toLowerCase();
  const ns = normalizeArabicName(s);
  const matches = (name: string | null | undefined, phone?: string | null) =>
    !s || normalizeArabicName(`${name ?? ""} ${phone ?? ""}`).includes(ns);

  const activeCustomers = customers.filter((c) => c.active !== false);
  const remaining: Customer[] = [];
  const done: Customer[] = [];
  for (const c of activeCustomers) {
    if (!matches(c.name, c.phone)) continue;
    if (visitedIds.has(c.id)) done.push(c);
    else remaining.push(c);
  }
  done.sort(
    (a, b) =>
      (lastVisitById.get(b.id) ?? "").localeCompare(lastVisitById.get(a.id) ?? "") ||
      a.name.localeCompare(b.name, "ar"),
  );

  const customerIds = new Set(customers.map((c) => c.id));
  const doneNames = new Set(done.map((c) => c.name));
  const orphanVisits = today.filter(
    (v) => (!v.customer_id || !customerIds.has(v.customer_id)) && !doneNames.has(v.customer_name) && matches(v.customer_name),
  );

  return {
    today,
    invoiceVisits,
    visitedIds,
    remaining,
    done,
    orphanVisits,
    visitedTotal: done.length + orphanVisits.length,
    lastVisitById,
    visitCountById,
  };
}
