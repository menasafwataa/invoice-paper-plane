/**
 * **كتابة خانة رقم في جدول البنود: بعد ما يخلص، مش مع كل حرف** (٢١ ديسمبر ٢٠٢٦، مينا: تجميد وهو
 * بيكتب في خانة السعر).
 *
 * الخانة بتحتفظ بالنص اللي بيكتبه فورًا (`NumberField`)، والرقم بيوصل لبنود الفاتورة بعد توقف قصير أو
 * عند الخروج من الخانة. قبل كده كل ضغطة كانت بتعمل `setItems` للفاتورة كلها: ١١ سطر + إجماليات +
 * «آخر سعر من المورد» بيتحسبوا من الأول مع كل رقم.
 */
export const ITEM_WRITE_DELAY_MS = 250;

export interface ItemWriteQueue {
  /** رقم اتكتب في خانة — بيتطبق بعد `delayMs` من آخر كتابة على نفس الخانة. */
  schedule(key: string, value: number): void;
  /** الخروج من الخانة: اللي اتكتب بيتطبق فورًا. */
  flush(key: string): void;
  /** قبل الحفظ: كل اللي لسه معلّق بيتطبق. */
  flushAll(): void;
  /** هل فيه رقم معلّق للخانة دي؟ (للاختبار وللحفظ) */
  pending(key: string): number | undefined;
}

export function createItemWriteQueue(
  apply: (key: string, value: number) => void,
  delayMs: number = ITEM_WRITE_DELAY_MS,
): ItemWriteQueue {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const values = new Map<string, number>();
  const run = (key: string) => {
    const value = values.get(key);
    if (value === undefined) return;
    values.delete(key);
    apply(key, value);
  };
  return {
    schedule(key, value) {
      values.set(key, value);
      const prev = timers.get(key);
      if (prev) clearTimeout(prev);
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          run(key);
        }, delayMs),
      );
    },
    flush(key) {
      const timer = timers.get(key);
      if (timer) {
        clearTimeout(timer);
        timers.delete(key);
      }
      run(key);
    },
    flushAll() {
      for (const key of [...values.keys()]) {
        const timer = timers.get(key);
        if (timer) clearTimeout(timer);
        timers.delete(key);
        run(key);
      }
    },
    pending(key) {
      return values.get(key);
    },
  };
}
