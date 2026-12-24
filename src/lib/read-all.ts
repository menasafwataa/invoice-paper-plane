import { useQuery } from "@tanstack/react-query";
import { noteMirrorRead } from "./freeze-probe";
import { lastUserId, readOfflineEntry } from "./offline-cache";
import { readQueue } from "./offline-queue";
import { readWrites } from "./write-queue";
import { devicePartyBalances } from "./party-balances";
import type { Expense, Invoice, InvoiceItem, Party, Payment, Product } from "./types";

/**
 * **مصدر قراءة واحد** (٢٣ ديسمبر ٢٠٢٦).
 *
 * البرنامج محلي بالكامل: مفيش سيرفر يفضّي الطابور، فالكتابة بتفضل في `oqueue-v2` / `owrites-v1` والجداول
 * المحفوظة ممكن تبقى فاضية. كل شاشة كانت بتقرا من مكان مختلف، فطلع رقمين لنفس الحاجة: `/parties` ٣٨
 * و`/collections` صفر، والنسخة الاحتياطية فاضية، والعدّاد «0 فاتورة».
 *
 * القاعدة: **الطابور فوق الجداول، بلا تكرار بالـ`id`** (الطابور يكسب لأنه الأحدث). قراءة بس — مفيش أي
 * كتابة هنا، ومسار الحفظ ما بيتلمسش.
 */
export type ReadKind = "invoices" | "payments" | "parties" | "products" | "stock" | "cheques" | "expenses";

const ENTRY: Record<string, string> = {
  invoices: "invoices",
  payments: "payments",
  customers: "customers",
  suppliers: "suppliers",
  products: "products",
  cheques: "cheques",
  expenses: "expenses",
};

async function uid(): Promise<string | undefined> {
  try {
    return (await lastUserId()) ?? undefined;
  } catch {
    return undefined;
  }
}

async function savedRows<T>(key: string, user: string | undefined): Promise<T[]> {
  const rows = await readOfflineEntry<unknown>(key, user ?? null).catch(() => undefined);
  if (Array.isArray(rows)) return rows as T[];
  return rows && typeof rows === "object" ? [rows as T] : [];
}

/** الطابور فوق الجداول: نفس المعرّف يتحسب مرة واحدة، والطابور يكسب. */
function merge<T extends { id?: string }>(saved: T[], queued: T[]): T[] {
  if (queued.length === 0) return saved;
  const byId = new Map<string, T>();
  saved.forEach((r, i) => byId.set(r?.id ?? `#${i}`, r));
  queued.forEach((r, i) => byId.set(r?.id ?? `#q${i}`, r));
  return [...byId.values()];
}

function queuedInvoices(user: string | undefined): Invoice[] {
  if (!user) return [];
  return readQueue(user)
    .filter((q) => q?.invoice && !q.invoiceSent)
    .map(
      (q) =>
        ({
          id: q.localId,
          ...q.invoice,
          created_at: q.invoice.created_at ?? new Date(q.createdAt).toISOString(),
          invoice_items: (q.items ?? []) as InvoiceItem[],
        }) as unknown as Invoice,
    );
}

export async function readAll(kind: ReadKind): Promise<unknown[]> {
  const user = await uid();
  if (kind === "invoices") {
    const saved = await savedRows<Invoice>(ENTRY["invoices"]!, user);
    return merge(saved, queuedInvoices(user));
  }
  if (kind === "payments") {
    const saved = await savedRows<Payment>(ENTRY["payments"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "payment")
          .map((w) => ({ ...((w.args as { payload?: object }).payload ?? {}), id: (w.args as { id?: string }).id ?? w.clientId }) as Payment)
      : [];
    return merge(saved, queued);
  }
  if (kind === "parties") {
    const customers = await savedRows<Party>(ENTRY["customers"]!, user);
    const suppliers = await savedRows<Party>(ENTRY["suppliers"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "party")
          .map((w) => {
            const a = w.args as { id?: string | null; kind?: string; payload?: object };
            return {
              ...(a.payload ?? {}),
              id: a.id ?? w.clientId,
              party_type: a.kind === "suppliers" ? "supplier" : "customer",
              created_at: new Date(w.createdAt).toISOString(),
            } as unknown as Party;
          })
      : [];
    const customersQ = queued.filter((p) => (p as { party_type?: string }).party_type !== "supplier");
    const suppliersQ = queued.filter((p) => (p as { party_type?: string }).party_type === "supplier");
    return [...merge(customers, customersQ), ...merge(suppliers, suppliersQ)];
  }
  if (kind === "products") {
    const saved = await savedRows<Product>(ENTRY["products"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "product")
          .map((w) => {
            const a = w.args as { id?: string | null; payload?: object };
            return { ...(a.payload ?? {}), id: a.id ?? w.clientId, created_at: new Date(w.createdAt).toISOString() } as Product;
          })
      : [];
    return merge(saved, queued);
  }
  if (kind === "expenses") {
    const saved = await savedRows<Expense>(ENTRY["expenses"]!, user);
    const queued = user
      ? readWrites(user)
          .filter((w) => w.op === "expense")
          .map((w) => ({ ...((w.args as { payload?: object }).payload ?? {}), id: (w.args as { id?: string }).id ?? w.clientId }) as Expense)
      : [];
    return merge(saved, queued);
  }
  return savedRows<unknown>(ENTRY[kind] ?? kind, user);
}

/**
 * **كل الأرصدة مرة واحدة** — الشاشات بتعرض قايمة أطراف، فنداء لكل طرف معناه ١٠٠٠ نداء على ١٠٠٠ عميل.
 * نفس `devicePartyBalances` اللي كل الشاشات بتستخدمه، فوق صفوف `readAll`.
 */
export async function balancesOfParties(): Promise<Map<string, number>> {
  const [parties, invoices, payments] = await Promise.all([
    readAll("parties") as Promise<Party[]>,
    readAll("invoices") as Promise<Invoice[]>,
    readAll("payments") as Promise<Payment[]>,
  ]);
  return devicePartyBalances({
    customers: parties.filter((p) => (p as { party_type?: string }).party_type !== "supplier"),
    suppliers: parties.filter((p) => (p as { party_type?: string }).party_type === "supplier"),
    invoices: invoices as never,
    payments: payments as never,
  });
}

/** رصيد طرف واحد — غلاف حوالين `balancesOfParties` عشان ما يبقاش فيه حساب تاني في البرنامج. */
export async function balanceOfParty(id: string): Promise<number> {
  const map = await balancesOfParties();
  for (const [key, value] of map) if (key.endsWith(`:${id}`)) return value;
  return 0;
}

/**
 * نفس `readAll` كخطاف للشاشات: مصدر واحد، وكاش واحد. الشاشات اللي بتعرض عملاء أو فواتير بتقرا منه
 * بدل ما كل واحدة تنادي استعلامها — أي مكان لسه بيقرا الجداول مباشرة بيفضل شايف صفر.
 */
export function useReadAll<T = unknown>(kind: ReadKind): T[] {
  const { data } = useQuery({
    queryKey: ["read_all", kind],
    queryFn: () => readAll(kind),
    staleTime: 0,
  });
  // **عدّاد التجميد**: كل قراءة من ميرور الجهاز بتتعدّ، وكل نسخة جديدة بتتحسب — الرقم في سجل التشغيل.
  noteMirrorRead(String(kind), data);
  return (data ?? []) as T[];
}
