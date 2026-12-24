/**
 * **بوابة الحفظ المؤجّل** (٢٥ ديسمبر ٢٠٢٦، vc272).
 *
 * `saveInner` بيأجّل الحفظ رندر واحد لما يكون في كتابة معلّقة (عشان البنود والإجماليات تتحسب من نفس
 * القائمة، vc270). اللي نادى الحفظ لازم يفضل مستني لحد ما الحفظ يخلص فعلاً.
 *
 * **العيب اللي البوابة دي بتقفله:** الإفكت كان بينادي `saveInner` **قبل** ما يمسح البوابة، فأول سطر
 * في النداء الجديد (`if (saveGate.current) await ...`) كان بيلاقي البوابة لسه مقفولة ويستنى نفسه —
 * الحفظ يقف للأبد: الزرار بيتداس، مفيش مستند، مفيش رسالة. القاعدة: **البوابة تتفتح قبل النداء**.
 */
export interface SaveGate {
  /** البوابة مقفولة (حفظ مستني)؟ */
  readonly pending: boolean;
  /** اقفلها لو مش مقفولة، وارجّع الوعد اللي اللي نادى الحفظ بيستناه. */
  open(): Promise<void>;
  /** افتحها وارجّع اللي بيبلّغ اللي مستني — **قبل** ما تشغّل الحفظ الجديد. */
  resume(): (() => void) | null;
  /** اقفلها من غير مستني (الحفظ خلص في نفس النداء). */
  settle(): void;
}

export function createSaveGate(): SaveGate {
  let current: { promise: Promise<void>; release: () => void } | null = null;
  return {
    get pending() {
      return current !== null;
    },
    open() {
      if (!current) {
        let release: () => void = () => {};
        const promise = new Promise<void>((resolve) => {
          release = resolve;
        });
        current = { promise, release };
      }
      return current.promise;
    },
    resume() {
      const done = current;
      current = null;
      return done ? done.release : null;
    },
    settle() {
      current = null;
    },
  };
}
