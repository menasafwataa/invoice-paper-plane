/**
 * **سجل تشخيص على الجهاز** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد): الكونسول مش متاح على تليفون مينا، فالأسباب
 * اللي كانت بتتطبع في الكونسول بتتسجل هنا كمان وتتعرض في شاشة «تشخيص» جوه الإعدادات، ومعاها زرار
 * بينسخ النص كله عشان يتبعت بضغطة.
 *
 * **بناء تشخيصي بس.** السجل نفسه مش بيعمل أي حساب ولا بيمس أي رقم — بيحفظ اللي اتقال خلاص.
 */
export interface DiagEntry {
  at: string;
  tag: string;
  payload: Record<string, unknown>;
}

const MAX = 200;
const entries: DiagEntry[] = [];

export function recordDiag(tag: string, payload: Record<string, unknown> = {}): void {
  try {
    entries.push({ at: new Date().toISOString(), tag, payload });
    if (entries.length > MAX) entries.shift();
  } catch {
    /* السجل ما يكسرش حاجة */
  }
}

export function diagEntries(): DiagEntry[] {
  return [...entries];
}

export function clearDiag(): void {
  entries.length = 0;
}

/** نص واحد للنسخ: كل سطر «الوقت · الوسم · الحمولة». */
export function diagText(extra: Record<string, unknown> = {}): string {
  const head = Object.entries(extra)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join("\n");
  const body = diagEntries()
    .map((e) => `${e.at} · ${e.tag} · ${JSON.stringify(e.payload)}`)
    .join("\n");
  return [head, body].filter(Boolean).join("\n\n");
}
