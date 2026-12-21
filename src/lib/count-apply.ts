import { rememberLocalProductQtysLoose } from "./local-products";

/**
 * **مفيش مهلة على كتابة الجرد** (٢١ ديسمبر ٢٠٢٦، مينا). كان فيه سقف ٢٠ ثانية، والسجل بتاعه ورّى إن
 * الكتابة عدّته: «الحفظ خد وقت أطول من المسموح» ثم «اتكتب ٠». الكتابة على **قرص الجهاز**، ومهلتها
 * معناها إن الجرد بيرجع لورا من غير سبب. اللي بيتأجل هو الشبكة، مش القرص.
 */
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
): Promise<CountApplyResult> {
  const nameOf = (id: string) => names.get(id) ?? id;
  try {
    const outcome = await rememberLocalProductQtysLoose(userId, counts).catch(() => "error" as const);
    if (outcome === "error") {
      return {
        saved: [],
        timedOut: false,
        failed: [...counts.keys()].map((id) => ({ id, name: nameOf(id), reason: "error" as const })),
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
  } catch {
    return {
      saved: [],
      timedOut: false,
      failed: [...counts.keys()].map((id) => ({ id, name: nameOf(id), reason: "error" as const })),
    };
  }
}
