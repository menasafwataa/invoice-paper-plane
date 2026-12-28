/**
 * **النسخة المحفوظة تبدأ بعد أول رسم** (٢٨ ديسمبر ٢٠٢٦، قياس الفتح ×8).
 *
 * التتبّع على 506dd7bb: `beforeLoad` بيخلص عند ٥٨٠ مللي، وأول رسم للشل عند ٢٨٥٠–٢٩٨٠، وأول محتوى
 * ٣٢١٤. وفي النص ده كان `hydrateOfflineCache` شغال من أول `beforeLoad`: تنضيف المداخل (٢٠–٥٦٧ مللي)
 * وقراءة IndexedDB وتحويل السجلات لكائنات — كله على الخيط الرئيسي، بين كل رسمة واللي بعدها.
 *
 * الشاشة الأولى مابتعتمدش عليه: الرئيسية بترسم من اللقطة المحفوظة والقاعدة. فبدل ما ينافس أول رسم،
 * بيستنى لحد ما الشل يرسم مرة واحدة، وبعدها يبدأ. السقف الزمني (٤ ثواني) موجود عشان أي عيب في
 * العلامة ما يمنعش النسخة إنها تتحمّل خالص.
 */
let painted = false;
const waiters: Array<() => void> = [];

/** الشل رسم. بيتنادى من `markFirstPaint` في شل المسارات. */
export function noteFirstPaint(): void {
  if (painted) return;
  painted = true;
  while (waiters.length) {
    const go = waiters.shift();
    try {
      go?.();
    } catch {
      /* مستنٍي بايظ ما يوقفش الباقي */
    }
  }
}

/** بترجع لما الشل يرسم — أو بعد السقف لو العلامة ما جاتش. */
export function afterFirstPaint(maxMs = 4000): Promise<void> {
  if (painted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    waiters.push(finish);
    if (typeof setTimeout === "function") setTimeout(finish, maxMs);
  });
}

/** للاختبارات: بترجّع الحالة لأولها. */
export function resetFirstPaintForTests(): void {
  painted = false;
  waiters.length = 0;
}

/** هل الشل رسم فعلًا؟ (قراءة بس، للاختبار والتتبّع) */
export function firstPaintDone(): boolean {
  return painted;
}
