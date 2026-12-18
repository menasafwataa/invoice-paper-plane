/**
 * A number the device picked can be refused by the server and replaced (see `flushQueue`). If the
 * sheet already came out of the printer with the old number, the customer is holding paper that no
 * longer matches the system, and nothing on the screen would ever say so. This keeps two things per
 * user: the numbers that actually went onto paper or into a message from this device, and the
 * numbers that were replaced after that. The invoice then says it in his words instead of staying
 * quiet, and the notice goes away the moment it is printed again with the new number.
 */

export interface NumberChange {
  /** The number that was on the paper. */
  from: string;
  /** The number the invoice carries now. */
  to: string;
  /** When the replacement happened. */
  at: number;
}

const printedKey = (userId: string) => `oprinted-v1:${userId}`;
const changesKey = (userId: string) => `onumber-changes-v1:${userId}`;

/**
 * أرقام الورق اللي في الجلسة دي، لو التخزين رفض.
 *
 * التحذير «الرقم اتغيّر بعد الطباعة» بيعتمد على إن الرقم اتسجل وقت الطباعة. لو التخزين رفض،
 * السجل كان بيضيع والتحذير ما يظهرش خالص — والمستخدم ماسك ورقة برقم مش بتاع الفاتورة. الذاكرة
 * بتخلّي التحذير شغال لحد ما البرنامج يتقفل على الأقل.
 */
const printedInMemory = new Map<string, string[]>();

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

const clean = (n: string | null | undefined): string => String(n ?? "").trim();

/** Every number that has gone onto paper or into a message from this device. */
export function readPrinted(userId: string): string[] {
  let stored: string[] = [];
  try {
    const raw = storage()?.getItem(printedKey(userId));
    const v = raw ? JSON.parse(raw) : [];
    stored = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  } catch {
    stored = [];
  }
  const memory = printedInMemory.get(userId) ?? [];
  if (!memory.length) return stored;
  const seen = new Set(stored);
  return [...stored, ...memory.filter((n) => !seen.has(n))];
}

/** Records that this number went out on paper (or in a message), so a later change can be seen. */
export function markPrinted(userId: string, number: string | null | undefined): void {
  const n = clean(number);
  if (!userId || !n) return;
  const all = readPrinted(userId);
  if (all.includes(n)) return;
  all.push(n);
  const recent = all.slice(-500);
  try {
    const store = storage();
    if (!store) throw new Error("no storage");
    // A device keeps its recent paper, not every sheet it ever printed.
    store.setItem(printedKey(userId), JSON.stringify(recent));
    // التخزين شغال: مفيش داعي لنسخة في الذاكرة، والقراءة تفضل من مكان واحد.
    printedInMemory.delete(userId);
  } catch {
    // التخزين رفض: النسخة في الذاكرة بتخلّي التحذير شغال في الجلسة دي بدل ما يختفي خالص.
    printedInMemory.set(userId, recent);
  }
}

export function wasPrinted(userId: string, number: string | null | undefined): boolean {
  const n = clean(number);
  return !!n && readPrinted(userId).includes(n);
}

export function readNumberChanges(userId: string): NumberChange[] {
  try {
    const raw = storage()?.getItem(changesKey(userId));
    const v = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v.filter(
      (c): c is NumberChange =>
        !!c && typeof c.from === "string" && typeof c.to === "string" && c.from !== "" && c.to !== "",
    );
  } catch {
    return [];
  }
}

/**
 * Remembers that an invoice whose old number was on paper now carries a new one. Called only when the
 * old number was actually printed: an invoice nobody ever printed changes number in silence.
 */
export function recordNumberChange(userId: string, from: string, to: string, at = Date.now()): void {
  const a = clean(from);
  const b = clean(to);
  if (!userId || !a || !b || a === b) return;
  try {
    const all = readNumberChanges(userId).filter((c) => c.to !== b);
    all.push({ from: a, to: b, at });
    storage()?.setItem(changesKey(userId), JSON.stringify(all.slice(-200)));
  } catch {
    /* nothing to warn with, but the invoice itself is unaffected */
  }
}

/** The replacement behind a number, when that number came from one. */
export function numberChangeFor(userId: string, number: string | null | undefined): NumberChange | null {
  const n = clean(number);
  if (!n) return null;
  return readNumberChanges(userId).find((c) => c.to === n) ?? null;
}

/**
 * What the invoice should say, or null for silence: a change is worth telling him about only while
 * the new number has not been printed. Once it is on paper, the paper matches again.
 */
export function staleNumberNotice(userId: string, number: string | null | undefined): NumberChange | null {
  const c = numberChangeFor(userId, number);
  if (!c) return null;
  return wasPrinted(userId, c.to) ? null : c;
}

/** The invoice was printed again with its new number: the notice has done its job. */
export function clearNumberChange(userId: string, number: string | null | undefined): void {
  const n = clean(number);
  if (!userId || !n) return;
  try {
    const left = readNumberChanges(userId).filter((c) => c.to !== n);
    storage()?.setItem(changesKey(userId), JSON.stringify(left));
  } catch {
    /* nothing to clear */
  }
}
