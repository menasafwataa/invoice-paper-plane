import { remainingOf } from "./accounting";
import { effectOf } from "./balance-chain";
import { round2 } from "./format";
import { balanceBlockOf } from "./invoice-balance-block";
import { numberTail } from "./invoice-order";
import { readInvoiceDocuments, writeOfflineEntry } from "./offline-cache";
import { readAll } from "./read-all";
import { rememberStoredBalance } from "./stored-balance";
import type { Invoice, Payment } from "./types";

/**
 * **ترحيل مرة واحدة: بلوك الحساب على الفواتير القديمة + رصيد كل طرف** (٢٨ ديسمبر ٢٠٢٦).
 *
 * مينا وافق بعد ما شاف الأرقام على نسخته: ١٠٨٣٢ فاتورة · ١٠٨١٧ هيتكتب عليها البلوك · ١٥ بلا طرف
 * تفضل لحظية · ٢٠٨ طرف · الفرق صفر. الشروط اللي طلبها:
 *
 * 1. **مرة واحدة لكل جهاز** — علامة محفوظة (`balance-backfill-v1:<user>`) بتخلي التاني ما يعملش حاجة.
 * 2. **مفيش رقم فاتورة بيتغيّر ومفيش رصيد طرف بيتغيّر**: بيكتب القيم المحسوبة زي ما هي.
 * 3. **لو اتقطع في النص بيكمل من مكانه** — المؤشر بيتحفظ مع كل دفعة.
 * 4. شريط تقدّم بسيط والبرنامج يفضل شغال: الشغل بدفعات، وبين كل دفعة وبين اللي بعدها الواجهة بتتنفس.
 *
 * والحساب نفسه هو حساب الخطة بالحرف: ترتيب الكشف (وقت ← رقم ← معرّف)، ومستند واحد لكل رقم.
 */
const key = (uid: string) => `balance-backfill-v1:${uid}`;

export interface BackfillState {
  done: boolean;
  /** الفواتير اللي اتكتب عليها بلوك لحد دلوقتي. */
  written: number;
  /** الأطراف اللي رصيدها اتخزن. */
  parties: number;
  /** آخر فاتورة اتكتبت: «الطرف#الفاتورة» — منها بيكمل لو اتقطع. */
  cursor: string | null;
  /** إجمالي الفواتير اللي هتتكتب (للشريط). */
  total: number;
}

export const emptyBackfillState = (total = 0): BackfillState => ({
  done: false,
  written: 0,
  parties: 0,
  cursor: null,
  total,
});

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readBackfillState(uid: string): BackfillState {
  if (!uid) return emptyBackfillState();
  try {
    const raw = store()?.getItem(key(uid));
    if (!raw) return emptyBackfillState();
    const obj = JSON.parse(raw) as Partial<BackfillState>;
    return {
      done: !!obj.done,
      written: Number(obj.written) || 0,
      parties: Number(obj.parties) || 0,
      cursor: obj.cursor ? String(obj.cursor) : null,
      total: Number(obj.total) || 0,
    };
  } catch {
    return emptyBackfillState();
  }
}

export function saveBackfillState(uid: string, state: BackfillState): void {
  if (!uid) return;
  try {
    store()?.setItem(key(uid), JSON.stringify(state));
  } catch {
    /* التخزين رفض: الترحيل هيتعاد من الأول، والكتابة نفسها بنفس القيم */
  }
}

const time = (iso: string | null | undefined) => {
  const t = new Date(String(iso ?? "")).getTime();
  return Number.isFinite(t) ? t : 0;
};

/** ترتيب الكشف: الوقت، وبعده رقم المستند، وبعده المعرّف. */
export function statementOrder(a: Invoice, b: Invoice): number {
  const ta = time(a.created_at);
  const tb = time(b.created_at);
  if (ta !== tb) return ta - tb;
  const na = numberTail(a.number ?? null);
  const nb = numberTail(b.number ?? null);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
}

/** مستند واحد = حركة واحدة: نفس النوع ونفس الرقم = نفس المستند (زي `invoiceBalance`). */
export function uniqueDocuments(invoices: readonly Invoice[]): Invoice[] {
  const seen = new Set<string>();
  const out: Invoice[] = [];
  for (const inv of invoices) {
    const k = inv.number ? `${inv.invoice_type}|${inv.number}` : `id|${inv.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(inv);
  }
  return out;
}

export interface BackfillDeps {
  invoices: Invoice[];
  payments: Payment[];
  /** الافتتاحي لكل طرف (من صف الطرف على الجهاز). */
  opening: Map<string, number>;
  writeInvoice: (row: Invoice) => Promise<void>;
  writeBalance: (partyId: string, balance: number) => void;
  state: BackfillState;
  saveState: (state: BackfillState) => void;
  /** عدد الفواتير في الدفعة الواحدة قبل حفظ المؤشر. */
  chunk?: number;
  /** الواجهة تتنفس بين الدفعات. */
  yieldToUi?: () => Promise<void>;
  /** الشاشة اتقفلت أو المستخدم مشي: بنقف عند آخر دفعة محفوظة. */
  cancelled?: () => boolean;
}

/**
 * الشغل نفسه. بيشتغل على دفعات، وبيحفظ المؤشر بعد كل دفعة، وبيقف لو `cancelled`.
 *
 * **التشغيل التاني ما بيغيّرش حاجة**: القيم محسوبة من نفس البيانات بنفس الترتيب، فلو العلامة
 * ضاعت وكتب تاني، كل صف بياخد نفس البلوك بالحرف — والاختبار بيثبت ده.
 */
export async function runBackfill(deps: BackfillDeps): Promise<BackfillState> {
  const state: BackfillState = { ...deps.state };
  if (state.done) return state;
  const chunk = Math.max(1, Number(deps.chunk) || 200);
  const breathe = deps.yieldToUi ?? (() => new Promise<void>((r) => setTimeout(r, 0)));

  const byParty = new Map<string, Invoice[]>();
  for (const inv of deps.invoices) {
    const id = inv.party_id;
    if (!id) continue;
    const bucket = byParty.get(id);
    if (bucket) bucket.push(inv);
    else byParty.set(id, [inv]);
  }
  const partyIds = [...byParty.keys()].sort();
  state.total = partyIds.reduce((sum, id) => sum + uniqueDocuments(byParty.get(id) ?? []).length, 0);

  const paymentsByParty = new Map<string, Payment[]>();
  for (const p of deps.payments) {
    if (!p.party_id) continue;
    if (!paymentsByParty.has(p.party_id)) paymentsByParty.set(p.party_id, []);
    paymentsByParty.get(p.party_id)!.push(p);
  }
  const voucherDelta = (p: Payment) => {
    const amount = Number(p.amount) || 0;
    const normal = p.party_type === "customer" ? "in" : "out";
    return round2((p.direction ?? normal) === normal ? -amount : amount);
  };

  const [cursorParty, cursorInvoice] = String(state.cursor ?? "").split("#");
  let since = 0;
  let invoicesInChunk = 0;

  for (const partyId of partyIds) {
    if (deps.cancelled?.()) break;
    if (cursorParty && partyId < cursorParty) continue;
    const rows = uniqueDocuments(byParty.get(partyId) ?? []).sort(statementOrder);
    const vouchers = [...(paymentsByParty.get(partyId) ?? [])].sort((a, b) =>
      time((a as { created_at?: string }).created_at) - time((b as { created_at?: string }).created_at),
    );
    let previous = round2(deps.opening.get(partyId) ?? 0);
    const resumeAt = partyId === cursorParty && cursorInvoice ? rows.findIndex((r) => String(r.id) === cursorInvoice) + 1 : 0;
    // استكمال: بنمشي على اللي اتكتب قبل كده من غير ما نكتبه تاني.
    for (let i = 0; i < resumeAt; i += 1) {
      previous = round2(previous + effectOf(rows[i]!));
    }
    for (let i = resumeAt; i < rows.length; i += 1) {
      const inv = rows[i]!;
      const effect = effectOf(inv);
      const after = vouchers.reduce((sum, p) => (time((p as { created_at?: string }).created_at) > time(inv.created_at) ? round2(sum + voucherDelta(p)) : sum), 0);
      const block = balanceBlockOf(
        inv,
        {
          previous,
          effect,
          remaining: inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return" ? 0 : remainingOf(inv),
          current: round2(previous + effect + after),
        },
        String(inv.created_at ?? new Date().toISOString()),
      );
      if (block) {
        await deps.writeInvoice({ ...inv, balance_block: block } as Invoice);
        state.written += 1;
      }
      state.cursor = `${partyId}#${String(inv.id)}`;
      previous = round2(previous + effect);
      invoicesInChunk += 1;
      if (invoicesInChunk >= chunk) {
        deps.saveState({ ...state });
        invoicesInChunk = 0;
        if (deps.cancelled?.()) return state;
        await breathe();
      }
    }
    const balance = round2(previous + vouchers.reduce((sum, p) => round2(sum + voucherDelta(p)), 0));
    deps.writeBalance(partyId, balance);
    state.parties += 1;
    state.cursor = `${partyId}#`;
    deps.saveState({ ...state });
    since += 1;
    if (since >= 1) {
      since = 0;
      if (deps.cancelled?.()) return state;
      await breathe();
    }
  }

  if (!deps.cancelled?.()) {
    state.done = true;
    deps.saveState({ ...state });
  }
  return state;
}

/** هل الجهاز محتاج الترحيل؟ (مرة واحدة، وبعلامة) */
export function backfillNeeded(uid: string): boolean {
  return !!uid && !readBackfillState(uid).done;
}

/**
 * الترحيل على الجهاز: بيقرا الفواتير والسندات والأطراف من المخزن، ويكتب على كل فاتورة ليها طرف
 * بلوكها، ورصيد كل طرف — بنفس أرقام الخطة (فرق صفر).
 */
export async function runBalanceBackfill(
  uid: string,
  opts: { chunk?: number; onProgress?: (state: BackfillState) => void; cancelled?: () => boolean } = {},
): Promise<BackfillState> {
  const state = readBackfillState(uid);
  if (!uid || state.done) return state;
  const invoices = (await readInvoiceDocuments<Invoice>(uid).catch(() => [])) as Invoice[];
  if (invoices.length === 0) return state;
  const payments = (await readAll("payments").catch(() => [])) as Payment[];
  const parties = [
    ...((await readAll("parties").catch(() => [])) as Array<{ id?: string; opening_balance?: unknown }>),
  ];
  const opening = new Map<string, number>();
  for (const p of parties) {
    const id = String(p.id ?? "");
    if (!id) continue;
    opening.set(id, round2(Number(p.opening_balance) || 0));
  }
  const result = await runBackfill({
    invoices,
    payments,
    opening,
    writeInvoice: async (row) => {
      await writeOfflineEntry(uid, `invoice:${row.id}`, { data: row, savedAt: Date.now() });
      opts.onProgress?.(readBackfillState(uid));
    },
    writeBalance: (partyId, balance) => rememberStoredBalance(uid, partyId, balance),
    state,
    saveState: (next) => {
      saveBackfillState(uid, next);
      opts.onProgress?.(next);
    },
    chunk: opts.chunk ?? 200,
    ...(opts.cancelled ? { cancelled: opts.cancelled } : {}),
  });
  return result;
}
