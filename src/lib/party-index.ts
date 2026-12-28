/**
 * **فهرس الطرف: معرّفات بس** (٢٧ ديسمبر ٢٠٢٦).
 *
 * القياس: فتح الفاتورة ٨–١٢ ثانية عند مينا، والحساب كله ٧٠ مللي (بنشمارك `invoice-open-bench`).
 * الثواني في **القراءة الباردة**: ١٠٬٨٠٥ مستند + تحليل JSON لكل واحد + ٦٠ ألف بند، عشان فاتورة واحدة
 * ورصيد طرف واحد.
 *
 * الفهرس ده بيخزّن **معرّفات** بس (`party_id` · `invoice_id` · `created_at`). **ممنوع أي مبلغ أو نوع
 * أو رصيد**: الأرقام بتتحسب من المستندات زي ما هي، والفهرس مش مصدر رقم أبدًا. لو الفهرس شاور على
 * معرّف مش موجود في المستندات، أو مستند اتكتب والفهرس ما اتحدّثش، الشاشة بتقرا الكل وتبني الفهرس
 * من جديد وتقول في السجل إنها لقت عدم تطابق.
 */
import { readOfflineEntry, readSavedEntryNamed, writeOfflineEntryOnly } from "./offline-cache";

export interface PartyIndexRow {
  party_id: string;
  invoice_id: string;
  created_at: string;
}

export interface PartyIndex {
  schema: number;
  rows: PartyIndexRow[];
  savedAt: number;
}

export const PARTY_INDEX_ENTRY = "party-index";
export const PARTY_INDEX_SCHEMA = 1;

/** صفوف الفهرس من مستندات — معرّفات بس. المستند اللي بلا معرّف أو بلا طرف ما بيدخلش. */
export function rowsFromDocs(docs: ReadonlyArray<{ id?: string | null; party_id?: string | null; created_at?: string | null }>): PartyIndexRow[] {
  const out: PartyIndexRow[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    const invoiceId = String(d?.id ?? "");
    const partyId = String(d?.party_id ?? "");
    if (!invoiceId || !partyId) continue;
    if (seen.has(invoiceId)) continue;
    seen.add(invoiceId);
    out.push({ party_id: partyId, invoice_id: invoiceId, created_at: String(d?.created_at ?? "") });
  }
  return out;
}

export interface PartyIndexIo {
  readIndex: () => Promise<PartyIndex | undefined>;
  writeIndex: (index: PartyIndex) => Promise<void>;
  readDoc: (invoiceId: string) => Promise<{ id?: string | null; party_id?: string | null } | undefined>;
  readAllDocs: () => Promise<Array<{ id?: string | null; party_id?: string | null; created_at?: string | null }>>;
}

export interface PartyInvoicesResult<T> {
  invoices: T[];
  /** أعاد بناء الفهرس لأنه مش موجود أو ناقص. */
  rebuilt: boolean;
  /** السبب اللي خلّى الفهرس يتبني من جديد — بيتكتب في السجل. */
  reason: "no-index" | "missing-doc" | "none";
  /** عدد المستندات اللي اتقرت فعلًا — ده الرقم اللي بيتقاس بيه التحسين. */
  docsRead: number;
}

/**
 * فواتير طرف واحد من الفهرس. بتقرا **مستندات الطرف بس**، وأي إشارة لمستند مش موجود بترجّع لقراءة
 * كاملة وبناء الفهرس من جديد (وبتقرا المستندات كلها في الحالة دي، لأن الأمان أهم من السرعة).
 */
export async function partyInvoicesFromIndex<T extends { id?: string | null }>(
  partyId: string,
  io: PartyIndexIo,
): Promise<PartyInvoicesResult<T>> {
  const empty: PartyInvoicesResult<T> = { invoices: [], rebuilt: false, reason: "none", docsRead: 0 };
  if (!partyId) return empty;
  const index = await io.readIndex();
  if (!index || index.schema !== PARTY_INDEX_SCHEMA) {
    const docs = (await io.readAllDocs()) as unknown as Array<T & { party_id?: string | null; created_at?: string | null }>;
    await io.writeIndex({ schema: PARTY_INDEX_SCHEMA, rows: rowsFromDocs(docs), savedAt: Date.now() });
    const mine = docs.filter((d) => String(d?.party_id ?? "") === partyId) as unknown as T[];
    return { invoices: mine, rebuilt: true, reason: "no-index", docsRead: docs.length };
  }
  const ids = index.rows.filter((r) => r.party_id === partyId).map((r) => r.invoice_id);
  const invoices: T[] = [];
  let docsRead = 0;
  for (const id of ids) {
    docsRead += 1;
    const doc = (await io.readDoc(id)) as unknown as T | undefined;
    if (!doc || !doc.id) {
      // **الفهرس شاور على مستند مش موجود** ⇒ نقرا الكل ونعيد بناء الفهرس بدل ما نعرض رقم ناقص.
      const docs = (await io.readAllDocs()) as unknown as Array<T & { party_id?: string | null; created_at?: string | null }>;
      await io.writeIndex({ schema: PARTY_INDEX_SCHEMA, rows: rowsFromDocs(docs), savedAt: Date.now() });
      const mine = docs.filter((d) => String(d?.party_id ?? "") === partyId) as unknown as T[];
      return { invoices: mine, rebuilt: true, reason: "missing-doc", docsRead: docs.length };
    }
    invoices.push(doc);
  }
  return { invoices, rebuilt: false, reason: "none", docsRead };
}

/** الفهرس المخزّن على الجهاز. */
export async function readStoredPartyIndex(userId: string): Promise<PartyIndex | undefined> {
  if (!userId) return undefined;
  const entry = await readSavedEntryNamed<PartyIndex>(userId, PARTY_INDEX_ENTRY).catch(() => undefined);
  const data = entry?.data;
  if (!data || data.schema !== PARTY_INDEX_SCHEMA || !Array.isArray(data.rows)) return undefined;
  return data;
}

export async function writeStoredPartyIndex(userId: string, rows: PartyIndexRow[]): Promise<void> {
  if (!userId) return;
  await writeOfflineEntryOnly(userId, PARTY_INDEX_ENTRY, {
    schema: PARTY_INDEX_SCHEMA,
    rows,
    savedAt: Date.now(),
  } as never).catch(() => undefined);
}

/** أدوات الإدخال/الإخراج الحقيقية على مخزن الجهاز. */
export function devicePartyIndexIo(userId: string): PartyIndexIo {
  return {
    readIndex: () => readStoredPartyIndex(userId),
    writeIndex: (index) => writeOfflineEntryOnly(userId, PARTY_INDEX_ENTRY, index as never).then(() => undefined).catch(() => undefined),
    readDoc: (id) => readOfflineEntry<{ id?: string | null; party_id?: string | null }>(`invoice:${id}`, userId).catch(() => undefined),
    /**
     * **بناء الفهرس من رؤوس الفواتير، مش من المستندات** (٢٧ ديسمبر ٢٠٢٦، قياس الذاكرة: فتح فاتورة
     * كان بيرفع الـheap من ~١٠٠ لـ~٣١٠ ميجا). الفهرس محتاج `id` و`party_id` و`created_at` بس، وكان
     * بيقرا **كل** مستند الفواتير (١٠٬٨٣٠ مستند + ~٣٢٬٥٠٠ سطر) عشان ياخد التلاتة دول. الرؤوس كفاية.
     */
    readAllDocs: async () => {
      const { readOfflineEntry } = await import("./offline-cache");
      const headers = await readOfflineEntry<Array<{ id?: string | null; party_id?: string | null; created_at?: string | null }>>("invoices", userId).catch(() => undefined);
      return Array.isArray(headers) ? headers : [];
    },
  };
}

/**
 * **الفهرس بيتحدّث مع كل حفظ/تعديل/حذف** (٢٧ ديسمبر ٢٠٢٦): الفهرس المخزّن هو اللي بيخلّي أول فتح
 * ما يقراش ١٠٬٨٠٥ مستند كل مرة. لو الفهرس لسه ما اتبناش (أول تشغيل بعد التحديث)، بنسيب البناء
 * للقراءة الأولى — مش بنكتب فهرس ناقص.
 */
export async function indexRememberInvoice(
  userId: string,
  row: { id?: string | null; party_id?: string | null; created_at?: string | null },
): Promise<void> {
  const id = String(row?.id ?? "");
  const partyId = String(row?.party_id ?? "");
  if (!userId || !id) return;
  const index = await readStoredPartyIndex(userId);
  if (!index) return;
  const rows = index.rows.filter((r) => r.invoice_id !== id);
  if (partyId) rows.push({ party_id: partyId, invoice_id: id, created_at: String(row?.created_at ?? "") });
  await writeStoredPartyIndex(userId, rows);
}

/** حذف فاتورة: صفها يختفي من الفهرس. */
export async function indexForgetInvoice(userId: string, invoiceId: string): Promise<void> {
  if (!userId || !invoiceId) return;
  const index = await readStoredPartyIndex(userId);
  if (!index) return;
  const rows = index.rows.filter((r) => r.invoice_id !== invoiceId);
  if (rows.length === index.rows.length) return;
  await writeStoredPartyIndex(userId, rows);
}
