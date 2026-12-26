/**
 * **النسخة أهم من التنزيل** (٢٦ ديسمبر ٢٠٢٦، مينا واقف على الزرار): زرار «نسخة احتياطية» كان
 * بيستنى `syncInvoiceLines` تخلص. والسيرفر ميت، فالصفحة بتفشل وبتعيد المحاولة، والشاشة قاعدة
 * على «بنجهّز البنود» بلا نهاية — يعني **مفيش ملف خالص**. التنزيل بيكمّل في الخلفية، والملف بيطلع
 * بالبنود اللي على الجهاز، والنقص بيتقال بالرقم.
 *
 * الدالة دي هي السقف: بتستنى الشغل لحد المدة، وبعدها بتنده `onExpire` (اللي بيحط علامة الإيقاف)
 * وبترجع `false` فورًا. الشغل نفسه ما بيتلغيش — بيكمّل لوحده، وكل صفحة بتنزل بتتحفظ.
 */
export const LINES_BEFORE_BACKUP_MS = 5000;

export async function withinDeadline(work: Promise<unknown>, ms: number, onExpire: () => void): Promise<boolean> {
  let settled = false;
  return await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        onExpire();
      } catch {
        /* علامة الإيقاف مش شرط: الملف بيطلع برضه */
      }
      resolve(false);
    }, ms);
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    // `work` بيتمسك هنا عشان ما يبقاش rejection غير متعامل معاه بعد ما السقف يعدّي.
    void work.then(
      () => finish(true),
      () => finish(false),
    );
  });
}
