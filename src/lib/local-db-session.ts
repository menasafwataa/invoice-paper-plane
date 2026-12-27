import { createLocalDbClient, type LocalDbClient } from "./local-db-client";
import { dbWriteSeq, setDbWriteSink } from "./db-write-through";
import { canonicalPartyMap, canonicalPartyKey } from "./balance-keys";
import type { Payment } from "./types";
import { markLocalDbBlocked } from "./local-db-flags";
import { readDeviceSnapshot } from "./local-db-migrate";
import type { SnapshotForDb } from "./local-db";
import type { Invoice } from "./types";

/**
 * **قاعدة الجهاز للجلسة الواحدة** (٢٠ ديسمبر ٢٠٢٦): كل شاشة هتقرا من القاعدة بتشترك في نفس البناء —
 * بناء واحد للجلسة، مش بناء لكل شاشة.
 *
 * البناء بياخد ~٨٢٤ مللي على بيانات مينا، فمش بيتعمل في مسار أول رسم: الشاشة بتسأل، بتاخد `null`
 * وبتكمل بالطريقة القديمة (الذاكرة)، ولما البناء يخلص الشاشة بتبدّل للقاعدة في الرسم اللي بعده.
 * يعني التحويل التدريجي ما بيوقّفش شاشة، والشاشة اللي لسه على الذاكرة شغالة زي ما هي.
 */
export interface LocalDbSession {
  /** البناء الحالي (أو اللي خلص) — نفس الـpromise لأي شاشة تطلب في نفس الوقت. */
  client(): Promise<LocalDbClient | null>;
  /** العميل لو البناء خلص فعلًا، من غير انتظار. */
  current(): LocalDbClient | null;
}

let session: {
  userId: string;
  promise: Promise<LocalDbClient | null>;
  client: LocalDbClient | null;
  /**
   * **القاعدة تصلح تحسب الأرصدة؟** (٢٧ ديسمبر ٢٠٢٦): بتتعلّم أيوة بس لو مجموع كل طرف فيها طابق
   * `deviceBalancesFor` على نفس النسخة بالقرش، ومفيش كتابة حصلت في وسط البناء. غير كده `null`،
   * والشاشات تكمل من الذاكرة زي الأول.
   */
  balancesTrusted: boolean;
  /** سلسلة كتابات القاعدة: أي قراءة بتستنى اللي قبلها، فمفيش رقم قديم لحظة. */
  writes: Promise<void>;
} | null = null;

export function getLocalDbSession(userId: string, opts: { snapshot?: SnapshotForDb } = {}): LocalDbSession {
  if (!userId) return { client: async () => null, current: () => null };
  if (!session || session.userId !== userId) {
    const started: NonNullable<typeof session> = {
      userId,
      client: null,
      promise: Promise.resolve(null),
      balancesTrusted: false,
      writes: Promise.resolve(),
    };
    started.promise = (async () => {
      try {
        // العدّاد قبل النسخة: لو اتغيّر لحد ما البناء يخلص، القاعدة ما بتتعتمدش للأرصدة.
        const seqBefore = dbWriteSeq();
        // النسخة بتتقرا مرة واحدة، والبناء بيحصل من نفس النسخة اللي الشاشات شايفاها.
        const snapshot = opts.snapshot ?? (await readDeviceSnapshot());
        const client = createLocalDbClient();
        await client.init(snapshot);
        started.client = client;
        /**
         * **القاعدة بتتكتب مع الكاش** (٢٧ ديسمبر ٢٠٢٦): بعد ما القاعدة تتبني، أي حفظ أو تعديل أو حذف
         * بيوصلها في نفس اللحظة. لو القاعدة لسه ما اتبنتش، `started.client` بيفضل null والبلاغ بيروح
         * على الفاضي — والحفظ ما بيتأثرش.
         */
        setDbWriteSink((event) => {
          if (event.userId !== userId || !started.client) return;
          const client = started.client;
          started.writes = started.writes.then(() => applyDbWrite(client, event)).catch(() => undefined);
        });
        /**
         * **بوّابة التطابق عند كل فتحة** (٢٧ ديسمبر ٢٠٢٦): الأرصدة ما بتتقريش من القاعدة غير لما
         * مجموع كل طرف فيها يطابق `deviceBalancesFor` على نفس النسخة، وما يكونش فيه حفظ حصل في وسط
         * البناء. الفحص ده بيكلّف مِلّي ثانية واحدة مرة في الجلسة، وثمنه إن رقم غلط ما يوصلش للشاشة.
         */
        started.balancesTrusted = await balancesMatch(client, snapshot, seqBefore);
        return client;
      } catch {
        await markLocalDbBlocked(userId, { reason: "error" }).catch(() => undefined);
        return null;
      }
    })();
    session = started;
  }
  const mine = session;
  return { client: () => mine.promise, current: () => mine.client };
}

/** أول صفحة فواتير من القاعدة، أو null لو البناء لسه ما خلصش. */
export async function firstPageFromDb(userId: string, limit = 50): Promise<Invoice[] | null> {
  const client = getLocalDbSession(userId).current();
  if (!client) return null;
  return client.request<Invoice[]>({ kind: "page", offset: 0, limit });
}

export function resetLocalDbSessionForTests(): void {
  session = null;
}

/**
 * **تطبيق كتابة الكاش على القاعدة** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الأسماء اللي بتيجي من `offline-cache`:
 * - `invoice:<id>` — صف مستند واحد: بيتحفظ أو بيتشال.
 * - `payments` — القايمة كلها بتتكتب مع حفظ السند، فبنضيف اللي مش موجود بس.
 * - `invoices` / `invoices_full` — القايمة كلها: نفس الحكاية (اللي مش موجود بس).
 * - أي اسم تاني (أطراف، أصناف، إعدادات) مش من شغل الأرصدة هنا، وبيتم تجاهله.
 *
 * مفتاح الطرف بيتحسب بـ`canonicalPartyMap` على صفوف الأطراف اللي على الجهاز — نفس الدالة اللي
 * `balancesOfParties` بيمشي عليها، فمستند بمعرّف بديل بيقع على صف طرفه في القاعدة كمان.
 */
async function applyDbWrite(
  client: LocalDbClient,
  event: { kind: "write" | "delete"; name: string; data?: unknown },
): Promise<void> {
  const name = event.name;
  try {
    if (name.startsWith("invoice:")) {
      const id = name.slice("invoice:".length);
      if (event.kind === "delete") {
        await client.request({ kind: "deleteInvoice", id });
        return;
      }
      const row = event.data as { id?: string } | undefined;
      if (!row || !row.id) return;
      await client.request({ kind: "upsertInvoice", row: row as never, partyKey: await partyKeyFor(row as never) });
      return;
    }
    if (name === "payments" || name.startsWith("payments:")) {
      if (event.kind === "delete") return;
      const rows = Array.isArray(event.data) ? (event.data as Payment[]) : [];
      // قايمة فاضية = كل السندات اتشالت (الحذف بيكتب القايمة من غير الصف) — مش «قراءة فاشلة».
      if (!Array.isArray(event.data)) return;
      const ids = rows.map((r) => String(r?.id ?? "")).filter(Boolean);
      const missing = (await client.request<string[]>({ kind: "missingPayments", ids })) ?? [];
      const wanted = new Set(missing);
      for (const row of rows) {
        if (!wanted.has(String(row?.id ?? ""))) continue;
        await client.request({ kind: "upsertPayment", row, partyKey: await partyKeyFor(row as never) });
      }
      // القايمة كاملة: السند اللي مش فيها اتشال، ولازم يتشال من القاعدة كمان.
      await client.request({ kind: "prunePayments", ids });
      return;
    }
    if (name === "invoices" || name === "invoices_full" || name.startsWith("invoices:") || name.startsWith("invoices_full:")) {
      if (event.kind === "delete") return;
      const rows = Array.isArray(event.data) ? (event.data as Array<{ id?: string }>) : [];
      if (!rows.length) return;
      const ids = rows.map((r) => String(r?.id ?? "")).filter(Boolean);
      const missing = (await client.request<string[]>({ kind: "missingInvoices", ids })) ?? [];
      const wanted = new Set(missing);
      for (const row of rows) {
        if (!wanted.has(String(row?.id ?? ""))) continue;
        await client.request({ kind: "upsertInvoice", row: row as never, partyKey: await partyKeyFor(row as never) });
      }
    }
  } catch {
    /* القاعدة تحسين للسرعة: أي فشل هنا ما بيوقفش حفظ */
  }
}

/** مفتاح الطرف لصف مستند/سند — من صفوف الأطراف اللي على الجهاز. */
async function partyKeyFor(row: { party_id?: string | null }): Promise<string | null> {
  if (!row?.party_id) return null;
  try {
    const { readAll } = await import("./read-all");
    const parties = (await readAll("parties")) as never[];
    return canonicalPartyKey(canonicalPartyMap(parties as never), row.party_id);
  } catch {
    return row.party_id;
  }
}

/**
 * **بوّابة التطابق** (٢٧ ديسمبر ٢٠٢٦): القاعدة تصلح تحسب الأرصدة بس لو رقمها = رقم الشاشة.
 *
 * المقارنة على **كل طرف**، بالقرش، بين:
 * - `partyBalancesExactSql` جوه القاعدة، و
 * - `deviceBalancesFor` على نفس النسخة اللي القاعدة اتبنت منها (نفس دالة `balancesOfParties`).
 *
 * وأي كتابة حصلت في وسط البناء (`dbWriteSeq` اتغيّر) = القاعدة متأخرة عن الواقع ⇒ مش معتمدة.
 */
async function balancesMatch(client: LocalDbClient, snapshot: SnapshotForDb, seqBefore: number): Promise<boolean> {
  try {
    const rows = (await client.request<Array<{ key: string; balance: number }>>({ kind: "balancesExact" })) ?? [];
    const sql = new Map(rows.map((r) => [r.key, Number(r.balance) || 0]));
    const { deviceBalancesFor } = await import("./party-balances");
    const { tagParties } = await import("./balance-keys");
    const js = deviceBalancesFor(
      tagParties(snapshot.customers ?? [], snapshot.suppliers ?? []) as never,
      (snapshot.invoices ?? []) as never,
      (snapshot.payments ?? []) as never,
    );
    if (dbWriteSeq() !== seqBefore) return false;
    const cents = (n: number | undefined) => Math.round((n ?? 0) * 100) / 100;
    const keys = new Set<string>([...js.keys(), ...sql.keys()]);
    for (const key of keys) if (cents(js.get(key)) !== cents(sql.get(key))) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * **أرصدة الأطراف من قاعدة الجهاز** — أو `null` لو القاعدة مش جاهزة أو مش معتمدة.
 *
 * بتستنى أي كتابة قاعدة لسه ماشية الأول، فالصف اللي اتكتب من ثانية بيتحسب. الشاشة اللي بتاخد `null`
 * بتكمل على الذاكرة زي الأول — يعني التوصيل ده ما بيقدرش يخلي رقم يختفي.
 */
export async function localDbBalances(userId: string): Promise<Map<string, number> | null> {
  const current = session;
  if (!current || current.userId !== userId || !current.client || !current.balancesTrusted) return null;
  /**
   * **وفيه حاجة في الطابور ⇒ مفيش قاعدة** (٢٧ ديسمبر ٢٠٢٦): مستند اتحفظ ولسه ما اتكتبش كصف مستند
   * على الجهاز موجود في الذاكرة (بـ`withPendingRows`) ومش في القاعدة. الرقم لازم يبقى واحد، فبنرجع
   * للذاكرة لحد ما الطابور يفضى — والقاعدة بتبقى هي المصدر بعد كده.
   */
  try {
    const { readQueue } = await import("./offline-queue");
    const { readWrites } = await import("./write-queue");
    if (readQueue(userId).length > 0 || readWrites(userId).length > 0) return null;
  } catch {
    return null;
  }
  const client = current.client;
  await current.writes.catch(() => undefined);
  try {
    const rows = (await client.request<Array<{ key: string; balance: number }>>({ kind: "balancesExact" })) ?? [];
    if (rows.length === 0) return null;
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.key, Number(row.balance) || 0);
    return map;
  } catch {
    return null;
  }
}

/** تلات أرقام الرئيسية + العدّاد، من القاعدة بدل ما الفواتير تتحمّل في الرام. */
export interface DbSalesSnapshot {
  today: { sales: number; returns: number; net: number };
  month: { sales: number; returns: number; net: number };
  count: number;
}

type SalesSplit = { sales: number; returns: number; net: number };

/**
 * **أرقام الرئيسية من القاعدة** (٢٧ ديسمبر ٢٠٢٧): نفس بوابات `localDbBalances` بالحرف — القاعدة
 * جاهزة ومعتمدة، والطابور فاضي. غير كده `null`، والشاشة تكمل من الذاكرة زي الأول (يعني الرقم ما
 * بيختفيش، بس ممكن يتحمّل).
 */
export async function localDbSales(userId: string): Promise<DbSalesSnapshot | null> {
  const current = session;
  if (!current || current.userId !== userId || !current.client || !current.balancesTrusted) return null;
  try {
    const { readQueue } = await import("./offline-queue");
    const { readWrites } = await import("./write-queue");
    if (readQueue(userId).length > 0 || readWrites(userId).length > 0) return null;
  } catch {
    return null;
  }
  const client = current.client;
  await current.writes.catch(() => undefined);
  try {
    const { cairoDay, cairoMonth } = await import("./cairo-time");
    const day = cairoDay(new Date());
    const month = cairoMonth(new Date());
    const [today, monthAgg, count] = await Promise.all([
      client.request<SalesSplit>({ kind: "salesDaySplit", day }),
      client.request<SalesSplit>({ kind: "salesMonthSplit", month }),
      client.request<number>({ kind: "countKept" }),
    ]);
    if (!today || !monthAgg || typeof count !== "number") return null;
    return { today, month: monthAgg, count };
  } catch {
    return null;
  }
}

/**
 * **أحدث الصفحة للرئيسية** — نفس ترتيب `pageInvoices` (وهو نفس ترتيب `compareNewest`)، فالخمسة
 * اللي بتظهر فوق في «أحدث الفواتير» هما نفس الخمسة اللي كانت بتظهر من القايمة الكاملة.
 */
export async function localDbRecentInvoices(userId: string, limit = 50): Promise<Invoice[] | null> {
  const current = session;
  if (!current || current.userId !== userId || !current.client || !current.balancesTrusted) return null;
  try {
    const { readQueue } = await import("./offline-queue");
    const { readWrites } = await import("./write-queue");
    if (readQueue(userId).length > 0 || readWrites(userId).length > 0) return null;
  } catch {
    return null;
  }
  const client = current.client;
  await current.writes.catch(() => undefined);
  try {
    const rows = await client.request<Invoice[]>({ kind: "page", offset: 0, limit });
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}
