/**
 * حركة العهدة اللي على الجهاز ولسه ما اترفعتش.
 *
 * القاعدة (مينا): مفيش رقم يختفي. الحفظ بيقول «اتحفظ على الجهاز وبيتبعت لوحده»، فلازم الحركة تبان
 * في «الحركات» وتتحسب في «أرصدة العهدة» في نفس اللحظة — مش تستنى المزامنة. اللي حصل فعلًا
 * (قاسه التشغيل الفعلي): الحركة اتكتبت في الطابور بـ`amount: 300` وما ظهرتش على الشاشة خالص.
 */
import type { Advance } from "./types";
import type { QueuedWrite } from "./write-queue";

export interface ShownAdvance extends Advance {
  /** اتكتبت على الجهاز ولسه ما اترفعتش. */
  queued?: boolean;
}

/** الحركات الجاهزة للعرض: اللي في الطابور الأول (الأحدث)، وبعدها اللي على السيرفر. */
export function advancesWithQueued(advances: Advance[], writes: QueuedWrite[]): ShownAdvance[] {
  const queued: ShownAdvance[] = [];
  for (const w of writes) {
    if (w.op !== "advance") continue;
    const a = w.args as { member_id?: string; kind?: "give" | "settle"; amount?: number; note?: string | null };
    const amount = Number(a.amount) || 0;
    // حركة بلا مبلغ أو بلا مندوب مش حركة: ما تتضافش لرقم.
    if (!a.member_id || !(amount > 0)) continue;
    queued.push({
      id: `queued-${w.qid}`,
      member_id: String(a.member_id),
      kind: a.kind === "settle" ? "settle" : "give",
      amount,
      note: a.note ?? null,
      created_at: new Date(w.createdAt).toISOString(),
      queued: true,
    });
  }
  return [...queued, ...advances];
}

/** رصيد كل مندوب: تسليم بالزائد وتسوية بالناقص، والطابور داخل في الحساب. */
export function advanceBalances(rows: ShownAdvance[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of rows) out.set(a.member_id, (out.get(a.member_id) ?? 0) + (a.kind === "give" ? Number(a.amount) : -Number(a.amount)));
  return out;
}
