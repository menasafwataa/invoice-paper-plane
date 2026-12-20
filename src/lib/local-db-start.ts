import { isLocalOnly } from "./local-only";
import { localDbBlocked, localDbReady, markLocalDbBlocked } from "./local-db-flags";
import { migrateToLocalDb, readDeviceSnapshot, type MigrationReport } from "./local-db-migrate";

/**
 * **تشغيل الترقية مع بداية البرنامج** (٢٠ ديسمبر ٢٠٢٦).
 *
 * الترقية مش حاجة المستخدم يعملها: البرنامج بيعملها لوحده أول مرة يفتح على الجهاز بعد التحديث،
 * في الخلفية، من غير ما يوقف أي شاشة. قواعد مينا:
 *
 * - **مفيش أي مسح**: الترقية بتضيف قاعدة ونسخة احتياطية، والنسخة القديمة تفضل شغالة زي ما هي.
 * - **لو فيه فرق في أي رقم**: العلم ما بيتكتبش، والشاشات تفضل على الطريقة القديمة — يعني الترقية
 *   بترجع لورا لوحدها من غير ما حد يعمل حاجة.
 * - **مرة واحدة**: لو العلم موجود مفيش بناء تاني. ولو اتنادت من مكانين في نفس اللحظة، البناء واحد.
 * - **ما توقفش البرنامج أبدًا**: أي خطأ هنا بيتبلع، والشاشة اللي بيقرا منها المستخدم ما بتتأثرش.
 */

let inFlight: Promise<MigrationReport | null> | null = null;

/** للاختبارات: بتصفّر الحالة اللي بين النَدَاءات. */
export function resetLocalDbStartForTests(): void {
  inFlight = null;
}

export async function startLocalDbMigration(userId: string): Promise<MigrationReport | null> {
  if (!userId) return null;
  // الشركة اللي بسجل واحد بس هي اللي بتشتغل محلي بالكامل؛ غيرها لسه على السيرفر.
  if (!isLocalOnly()) return null;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      if (await localDbBlocked(userId)) return null;
      if (await localDbReady(userId)) return null;
      // على جهاز لسه ما نزّلش حاجة مفيش قاعدة تتبني: البناء هيحصل بعد أول تنزيل.
      const snapshot = await readDeviceSnapshot();
      if (!(snapshot.invoices ?? []).length) return null;
      const report = await migrateToLocalDb(userId, { snapshot });
      if (!report.compared) await markLocalDbBlocked(userId, { reason: "diffs", diffs: report.diffs.length });
      return report;
    } catch {
      // القاعدة المحلية تحسين، مش شرط لفتح البرنامج.
      await markLocalDbBlocked(userId, { reason: "error" }).catch(() => undefined);
      return null;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}
