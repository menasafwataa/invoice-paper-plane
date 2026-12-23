import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { storedUserId } from "./auth-session";
import { readWrites, writeQueuedRows } from "./write-queue";
import type { Payment } from "./types";

/**
 * **ترقيم السندات على الجهاز** (٢٤ ديسمبر ٢٠٢٦، ٣٣٥).
 *
 * السندات كانت بتتحفظ بلا رقم: القايمة وكشف الحساب بيقولوا «سند قبض» والفواتير جنبها 00001. جدول
 * السندات ملوش عمود رقم على القاعدة، والبرنامج محلي — فالرقم بيتولّد هنا، من نفس العدّاد المشترك
 * اللي الفواتير بتستخدمه، فما يتكررش مع أي مستند تاني.
 *
 * السندات القديمة بتاخد أرقامها **مرة واحدة** بترتيب تاريخها (ثم المعرّف) — رقم متسلسل، مش تخمين —
 * وأي سند ليه رقم بالفعل ما بيتلمسش.
 */

const SHARED_KEY = (uid: string) => `inumbers-local-v1:${uid}`;
const DONE_KEY = (uid: string) => `doc-numbers:v1:${uid}`;

function readCounters(uid: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(SHARED_KEY(uid));
    const v = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** الرقم التالي من العدّاد المشترك، ببادئة السند. */
export function nextReceiptNumber(uid: string): string {
  const counters = readCounters(uid);
  const previous = Math.max(Number(counters["__seq"]) || 0, ...Object.values(counters).map((v) => Number(v) || 0));
  const next = previous + 1;
  counters["__seq"] = next;
  try {
    localStorage.setItem(SHARED_KEY(uid), JSON.stringify(counters));
  } catch {
    /* التخزين رفض: الرقم ده لسه صالح للسند اللي في إيده */
  }
  return `S-${String(next).padStart(5, "0")}`;
}

export interface ReceiptNumberingReport {
  assigned: number;
  first: string | null;
  last: string | null;
  total: number;
}

/** يرقّم السندات اللي بلا رقم، مرة واحدة على الجهاز. ما بيرميش، وما بيكررش. */
export async function numberExistingReceipts(uid?: string): Promise<ReceiptNumberingReport | null> {
  if (typeof window === "undefined") return null;
  const user = uid ?? storedUserId();
  if (!user) return null;
  try {
    if (localStorage.getItem(DONE_KEY(user))) return null;
  } catch {
    return null;
  }
  const saved = (await readOfflineEntry<Payment[]>("payments", user)) ?? [];
  const rows = Array.isArray(saved) ? [...saved] : [];
  // السندات اللي لسه في الطابور كمان: هي سندات المستخدم، ومكانها القايمة زي غيرها.
  const queued = readWrites(user).filter((w) => w.op === "payment");
  let assigned = 0;
  let first: string | null = null;
  let last: string | null = null;
  const ordered = [...rows].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || String(a.id).localeCompare(String(b.id)));
  const numbered = new Map<string, string>();
  for (const p of ordered) {
    if (p.number) continue;
    const number = nextReceiptNumber(user);
    numbered.set(p.id, number);
    assigned += 1;
    first ??= number;
    last = number;
  }
  if (assigned > 0) {
    const next = rows.map((p) => (numbered.has(p.id) ? { ...p, number: numbered.get(p.id)! } : p));
    await writeOfflineEntry(user, "payments", { data: next, savedAt: Date.now(), queryKey: ["payments"] } as never);
    // والطابور: نفس الأرقام على الصفوف اللي لسه ما اتبعتتش.
    if (queued.length > 0) {
      const writes = readWrites(user).map((w) => {
        if (w.op !== "payment") return w;
        const id = (w.args as { id?: string }).id ?? w.clientId;
        const number = id ? numbered.get(id) : undefined;
        return number ? { ...w, args: { ...w.args, number } } : w;
      });
      writeQueuedRows(user, writes);
    }
  }
  try {
    localStorage.setItem(DONE_KEY(user), JSON.stringify({ at: Date.now(), assigned }));
  } catch {
    /* العلامة مساعدة */
  }
  return { assigned, first, last, total: rows.length };
}
