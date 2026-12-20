import { readQueue, removeQueued } from "./offline-queue";
import { dropWrite, readWrites } from "./write-queue";
import { readSavedListLoose } from "./offline-cache";
import { isLocalOnly } from "./local-only";
import type { Invoice } from "./types";

/**
 * **تنضيف طابور الإرسال القديم في الوضع المحلي** (٢٠ ديسمبر ٢٠٢٦، مينا).
 *
 * الشركة ذات المستخدم الواحد مفيش فيها إرسال، فالطابور اللي اتراكم قبل القرار ده بيفضل يعرض
 * مستندات «مش بتتبعت» ومحاولات قديمة. القاعدة اللي بنمشي عليها:
 *
 * 1. **مفيش مستند بيتمسح.** اللي بيتشال هو صف الطابور بس، وبعد ما نتأكد إن للمستند سجل محفوظ على
 *    الجهاز (نفس الرقم أو نفس المعرّف في قايمة الفواتير المحفوظة).
 * 2. اللي ملوش سجل محفوظ **بيفضل في الطابور** — مش بنمسح شغل ممكن يكون الوحيد الموجود.
 * 3. الجرد (`stock_count`) اللي فشل بـ«product not found» أثر مخزون ما اتعملش أصلًا (الصف فشل قبل
 *    ما يتطبق)، فمسحه من الطابور مش بيغيّر أي كمية.
 */
export interface PurgeReport {
  /** صفوف اتشالت لأن للمستند سجل محفوظ. */
  dropped: string[];
  /** صفوف فضلت لأن مفيش سجل محفوظ — مش بنلمسها. */
  kept: string[];
  /** الجرد الفاشل اللي اتشال (أثره ما اتعملش). */
  stockCounts: string[];
}

export async function purgeLegacyQueue(userId: string): Promise<PurgeReport> {
  const report: PurgeReport = { dropped: [], kept: [], stockCounts: [] };
  if (!userId || !isLocalOnly()) return report;

  const saved = (await readSavedListLoose<Invoice>("invoices").catch(() => undefined)) ?? [];
  const byNumber = new Set(saved.map((i) => String(i.number ?? "")).filter(Boolean));
  const byId = new Set(saved.map((i) => i.id));

  for (const row of readQueue(userId)) {
    const number = String(row.invoice?.number ?? "");
    const onDevice = byId.has(row.localId) || (number && byNumber.has(number));
    if (!onDevice) {
      report.kept.push(row.localId);
      continue;
    }
    removeQueued(userId, row.localId);
    report.dropped.push(row.localId);
  }

  for (const w of readWrites(userId)) {
    // الجرد اللي فشل: أثر المخزون ما اتعملش (الصف فشل قبل ما يتطبق)، فمسحه من الطابور آمن.
    if (w.op === "stock_count") {
      dropWrite(userId, w.qid);
      report.stockCounts.push(w.qid);
    }
  }
  return report;
}
