/**
 * **كتابة القاعدة مع الكتابة في الكاش** (٢٧ ديسمبر ٢٠٢٦).
 *
 * قاعدة الجهاز هي اللي هتحسب الأرصدة بـSQL (مش بتحميل كل الفواتير في الرام). ولو القاعدة اتكتبت مرة
 * واحدة في أول الجلسة، أول فاتورة يحفظها مينا مش هتظهر في رصيد العميل لحد ما يقفل البرنامج — رقم قديم
 * ولو للحظات، وده مرفوض.
 *
 * عشان كده الحفظ بيكتب في الاتنين في نفس اللحظة: الكاش (`offline-cache`) والقاعدة. الرابط بينهم
 * الموديول ده — **بلا أي import**، عشان ما يعملش دورة: `offline-cache` بتبلّغ، و`local-db-session`
 * بتسجّل اللي بيسمع. لو القاعدة لسه ما اتبنتش، البلاغ بيروح على الفاضي (مفيش قاعدة تتكتب).
 */
export type DbWriteSink = (event: {
  userId: string;
  /** "write" = صف اتكتب، "delete" = صف اتشال. */
  kind: "write" | "delete";
  /** اسم الصف في الكاش، مثل `invoice:<id>` أو `payments`. */
  name: string;
  data?: unknown;
}) => void;

let sink: DbWriteSink | null = null;
/**
 * **عدّاد الكتابات** (٢٧ ديسمبر ٢٠٢٦): القاعدة بتتبني من نسخة، ولو حصل حفظ في وسط البناء، النسخة
 * اللي القاعدة اتبنت منها ما بقتش الواقع. الجلسة بتقرا العدّاد قبل ما تقرا النسخة وبعده — لو اتغيّر،
 * البناء ما بيتعتمدش.
 */
let writes = 0;

export function dbWriteSeq(): number {
  return writes;
}

export function setDbWriteSink(next: DbWriteSink | null): void {
  sink = next;
}

/** بيتنادى بعد كتابة ناجحة في الكاش. الأخطاء بتتبلع: الكتابة في الكاش هي اللي بتوقّع الحفظ. */
export function noteDbWrite(userId: string, name: string, data: unknown): void {
  writes += 1;
  try {
    sink?.({ userId, kind: "write", name, data });
  } catch {
    /* القاعدة تحسين للسرعة، مش شرط للحفظ */
  }
}

/** بيتنادى بعد حذف صف من الكاش. */
export function noteDbDelete(userId: string, name: string): void {
  writes += 1;
  try {
    sink?.({ userId, kind: "delete", name });
  } catch {
    /* نفس السبب */
  }
}

/** للاختبارات: بيفصل اللي بيسمع. */
export function resetDbWriteSinkForTests(): void {
  sink = null;
}
