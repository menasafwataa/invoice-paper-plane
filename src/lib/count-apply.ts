import { rememberLocalProductQtysLoose } from "./local-products";

export const COUNT_APPLY_DEADLINE_MS = 20_000;

export interface CountApplyResult {
  saved: string[];
  failed: Array<{ id: string; name: string; reason: "missing" | "rejected" | "timeout" | "error" }>;
  timedOut: boolean;
}

/**
 * **كتابة الكميات المتعدّدة على الجهاز مع مهلة** (٢١ ديسمبر ٢٠٢٦، مينا): المهلة والتحويل للفشل
 * كانوا جوه الشاشة، فما كانش فيه اختبار بيقيس سلوكهم. هنا: كتابة بطيئة أو فاشلة **ما بترميش**،
 * وبترجّع الأصناف اللي فشلت بأسمائها وسببها، عشان الشاشة تقول اسم الصنف مش رقم.
 */
export async function applyCountedQuantities(
  userId: string,
  counts: Map<string, number>,
  names: Map<string, string>,
  opts: { deadlineMs?: number } = {},
): Promise<CountApplyResult> {
  const deadlineMs = opts.deadlineMs ?? COUNT_APPLY_DEADLINE_MS;
  const nameOf = (id: string) => names.get(id) ?? id;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), deadlineMs);
  });
  try {
    const outcome = await Promise.race([
      rememberLocalProductQtysLoose(userId, counts).catch(() => "error" as const),
      timeout,
    ]);
    if (outcome === "timeout" || outcome === "error") {
      return {
        saved: [],
        timedOut: outcome === "timeout",
        failed: [...counts.keys()].map((id) => ({
          id,
          name: nameOf(id),
          reason: outcome === "timeout" ? ("timeout" as const) : ("error" as const),
        })),
      };
    }
    const failed: CountApplyResult["failed"] = [
      ...outcome.missing.map((id) => ({ id, name: nameOf(id), reason: "missing" as const })),
      ...outcome.rejected.map((nameOrId) => ({
        id: nameOrId,
        name: names.get(nameOrId) ?? nameOrId,
        reason: "rejected" as const,
      })),
    ];
    return { saved: outcome.saved, failed, timedOut: false };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
