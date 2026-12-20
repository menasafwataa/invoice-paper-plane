import { getLocalDbSession } from "./local-db-session";
import type { Invoice } from "./types";

/**
 * **صفحة الفواتير من القاعدة، لشاشة الفواتير** (٢٠ ديسمبر ٢٠٢٦).
 *
 * الشاشة بتعرض ٥٠ صف وبتزيد ٥٠ مع «عرض المزيد»، وبتقفل القراءة الكاملة لما تكون على العرض
 * الافتراضي (من غير بحث ولا فلتر ولا فرع ولا ترتيب مختلف) — الصفوف بتيجي صفحات من القاعدة
 * والعدد والإجماليات من SQL. أي بحث أو فلتر بيرجّع الشاشة للذاكرة زي ما هي.
 *
 * الهوك مش بيوقف الشاشة: طول ما البناء ما خلصش بيرجّع `ready: false`، والشاشة بتكمل بطريقتها.
 */
export interface DbInvoicesView {
  ready: boolean;
  rows: Invoice[];
  total: number | null;
  netSales: number | null;
  purchases: number | null;
  /** بيجيب الصفحة اللي بعد اللي معروضة. */
  loadMore: () => Promise<void>;
  /** قراءة الصفحة الأولى والعدد والإجماليات. */
  load: () => Promise<void>;
}

/** الحالة بتبدأ فاضية وبتتعبّى من القاعدة لما البناء يخلص. */
export function emptyDbView(): DbInvoicesView {
  return { ready: false, rows: [], total: null, netSales: null, purchases: null, load: async () => undefined, loadMore: async () => undefined };
}

export const DB_PAGE_SIZE = 50;

/**
 * بيقرا صفحة من القاعدة على العميل اللي في الجلسة. بيرجّع `null` لو القاعدة لسه ما اتبنتش،
 * عشان الشاشة تفضل على الذاكرة بدل ما تعرض قايمة فاضية كأن مفيش فواتير.
 */
export async function readDbPage(
  userId: string,
  offset: number,
  limit = DB_PAGE_SIZE,
): Promise<{ rows: Invoice[]; total: number; netSales: number; purchases: number } | null> {
  const client = getLocalDbSession(userId).current();
  if (!client) return null;
  const [rows, total, netSales, purchases] = await Promise.all([
    client.request<Invoice[]>({ kind: "page", offset, limit }),
    client.request<number>({ kind: "count" }),
    client.request<number>({ kind: "salesTotal" }),
    client.request<number>({ kind: "purchasesTotal" }),
  ]);
  return { rows, total, netSales, purchases };
}
