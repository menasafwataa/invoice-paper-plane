import { blocksForParty, partyBalanceOf, timeOf } from "./balance-chain";
import { round2 } from "./format";
import { numberTail } from "./invoice-order";
import { readInvoiceDocuments, writeOfflineEntry } from "./offline-cache";
import { readAll } from "./read-all";
import { rememberStoredBalance } from "./stored-balance";
import type { Invoice, PartyType, Payment } from "./types";

/**
 * **ترحيل مرة واحدة: بلوك الحساب على الفواتير القديمة + رصيد كل طرف** (٢٨ ديسمبر ٢٠٢٦).
 *
 * مينا وافق بعد ما شاف الأرقام على نسخته: ١٠٨٣٢ فاتورة · ١٠٨١٧ هيتكتب عليها البلوك · ١٥ بلا طرف
 * تفضل لحظية · ٢٠٨ طرف · الفرق صفر. الشروط اللي طلبها:
 *
 * 1. **مرة واحدة لكل جهاز** — علامة محفوظة (`balance-backfill-v2:<user>`) بتخلي التاني ما يعملش حاجة.
 * 2. **مفيش رقم فاتورة بيتغيّر ومفيش رصيد طرف بيتغيّر**: بيكتب القيم المحسوبة زي ما هي.
 * 3. **لو اتقطع في النص بيكمل من مكانه** — المؤشر بيتحفظ مع كل دفعة.
 * 4. شريط تقدّم بسيط والبرنامج يفضل شغال: الشغل بدفعات، وبين كل دفعة وبين اللي بعدها الواجهة بتتنفس.
 *
 * والحساب نفسه هو حساب الخطة بالحرف: ترتيب الكشف (وقت ← رقم ← معرّف)، ومستند واحد لكل رقم.
 */
const key = (uid: string) => `balance-backfill-v3:${uid}`;

/**
 * **مفتاح الموافقة** (٢٨ ديسمبر ٢٠٢٦): الترحيل بيكتب أرقام في بيانات حقيقية، ومينا لسه ما وافقش على
 * الجولة اللي بتصحّح التواريخ الرقمية والاتجاهات الناقصة. الكود جاهز، والترحيل **ما بيشتغلش** على
 * أي جهاز غير لما المفتاح ده يتفتح بعد موافقته.
 */
const approvalKey = (uid: string) => `balance-backfill-approval-v1:${uid}`;

export function backfillApproved(uid: string): boolean {
  if (!uid) return false;
  try {
    return store()?.getItem(approvalKey(uid)) === "1";
  } catch {
    return false;
  }
}

/** بيتنادى بعد موافقة صاحب الجهاز بس. */
export function approveBackfill(uid: string, approved = true): void {
  if (!uid) return;
  try {
    store()?.setItem(approvalKey(uid), approved ? "1" : "0");
  } catch {
    /* التخزين رفض: الترحيل يفضل مقفول */
  }
}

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

const time = (value: string | number | null | undefined) => timeOf(value);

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
  /** نوع كل طرف لما يكون معروف من صف الطرف؛ وإلا بيتاخد من نوع فاتورته. */
  side?: Map<string, PartyType>;
  writeInvoice: (row: Invoice) => Promise<void>;
  writeBalance: (partyId: string, balance: number) => void;
  state: BackfillState;
  saveState: (state: BackfillState) => void;
  /** عدد الفواتير في الدفعة الواحدة قبل حفظ المؤشر. */
  chunk?: number;
  /** الواجهة تتنفس بين الدفعات. */
  yieldToUi?: () => Promise<void>;
  /** الشاشة اتقفلت أو المستخدم مشي: بنقف عند آخر دفعة محفوظة. */
  cancelled?: (() => boolean) | undefined;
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
  /** فاتورة ⇒ صاحبها: عشان السند المربوط بفاتورة و`party_id` بتاعه فاضي يتحسب على طرفه. */
  const invoiceParty = new Map<string, string>();
  for (const inv of deps.invoices) {
    const id = inv.party_id;
    if (!id) continue;
    if (inv.id) invoiceParty.set(String(inv.id), id);
    const bucket = byParty.get(id);
    if (bucket) bucket.push(inv);
    else byParty.set(id, [inv]);
  }
  const partyIds = [...byParty.keys()].sort();
  state.total = partyIds.reduce((sum, id) => sum + uniqueDocuments(byParty.get(id) ?? []).length, 0);

  const paymentsByParty = new Map<string, Payment[]>();
  for (const p of deps.payments) {
    /**
     * **السند المربوط بفاتورة بيخص صاحبها** (٣٠ ديسمبر ٢٠٢٦): نفس قاعدة الكشف (`belongsHere`)
     * والقايمة. كان `if (!p.party_id) continue;` فالسند كان بيقع من بلوكات الطرف ومن الرصيد
     * المخزّن اللي الترحيل بيحفظه — يعني رقم قديم بيفضل ناقص بعد ما الشاشة اتصلحت.
     */
    const partyId = p.party_id ?? (p.invoice_id ? invoiceParty.get(String(p.invoice_id)) : undefined);
    if (!partyId) continue;
    const bucket = paymentsByParty.get(partyId);
    if (bucket) bucket.push(p);
    else paymentsByParty.set(partyId, [p]);
  }

  const [cursorParty, cursorInvoice] = String(state.cursor ?? "").split("#");
  let invoicesInChunk = 0;

  for (const partyId of partyIds) {
    if (deps.cancelled?.()) break;
    if (cursorParty && partyId < cursorParty) continue;
    const rows = byParty.get(partyId) ?? [];
    const payments = paymentsByParty.get(partyId) ?? [];
    /**
     * **الحساب من دوال التطبيق نفسها** (`blocksForParty`): نفس الديدوب ونفس الترتيب ونفس دوال الأثر
     * اللي الشاشة والورق بيستخدموها — مش جمع بالإيد.
     */
    const side: PartyType = deps.side?.get(partyId) ?? sideOfInvoice(rows[0]);
    const opening = round2(deps.opening.get(partyId) ?? 0);
    const blocks = blocksForParty({ invoices: rows, payments, partyType: side, opening });
    const ordered = uniqueDocuments(rows)
      .filter((inv) => blocks.has(String(inv.id)))
      .sort(statementOrder);
    const resumeAt = partyId === cursorParty && cursorInvoice ? ordered.findIndex((r) => String(r.id) === cursorInvoice) + 1 : 0;
    for (let i = resumeAt; i < ordered.length; i += 1) {
      const inv = ordered[i]!;
      const block = blocks.get(String(inv.id))!;
      await deps.writeInvoice({ ...inv, balance_block: block } as Invoice);
      state.written += 1;
      state.cursor = `${partyId}#${String(inv.id)}`;
      invoicesInChunk += 1;
      if (invoicesInChunk >= chunk) {
        deps.saveState({ ...state });
        invoicesInChunk = 0;
        if (deps.cancelled?.()) return state;
        await breathe();
      }
    }
    deps.writeBalance(partyId, partyBalanceOf({ invoices: rows, payments, partyType: side, opening }));
    state.parties += 1;
    state.cursor = `${partyId}#`;
    deps.saveState({ ...state });
    if (deps.cancelled?.()) return state;
    await breathe();
  }

  if (!deps.cancelled?.()) {
    state.done = true;
    deps.saveState({ ...state });
  }
  return state;
}

/** نوع الطرف من نوع فاتورته: شراء ⇒ مورد، وغير كده ⇒ عميل. */
function sideOfInvoice(inv: Invoice | undefined): PartyType {
  const type = String(inv?.invoice_type ?? "");
  return type === "purchase" || type === "purchase_return" ? "supplier" : "customer";
}

/** هل الجهاز محتاج الترحيل؟ (مرة واحدة، وبعلامة) */
export function backfillNeeded(uid: string): boolean {
  // **ما بيشتغلش من غير موافقة**: المفتاح بيتفتح بعد ما صاحب الجهاز يوافق على كتابة الأرقام.
  return !!uid && backfillApproved(uid) && !readBackfillState(uid).done;
}

/**
 * الترحيل على الجهاز: بيقرا الفواتير والسندات والأطراف من المخزن، ويكتب على كل فاتورة ليها طرف
 * بلوكها، ورصيد كل طرف — بنفس أرقام الخطة (فرق صفر).
 */
export async function runBalanceBackfill(
  uid: string,
  opts: { chunk?: number; onProgress?: (state: BackfillState) => void; cancelled?: (() => boolean) | undefined } = {},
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
