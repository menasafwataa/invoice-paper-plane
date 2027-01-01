import { dropLocalQueued, readQueue } from "./offline-queue";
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
 *    الجهاز **بنفس المعرّف** في قايمة الفواتير المحفوظة.
 * 2. اللي ملوش سجل محفوظ **بيفضل في الطابور** — مش بنمسح شغل ممكن يكون الوحيد الموجود.
 *
 *    **المطابقة بالرقم اتشالت** (٢٣ ديسمبر ٢٠٢٦): الأرقام بتتكرر فعلًا (فاتورتين برقم 60759 عند
 *    مينا)، فصف معلّق كان بيتشال لأن فيه فاتورة **تانية** بنفس الرقم محفوظة — يعني شغل يختفي من
 *    الطابور من غير ما يتبعت. المعرّف بس هو اللي يقول «ده نفس المستند».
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
  const byId = new Set(saved.map((i) => String(i.id ?? "")).filter(Boolean));

  for (const row of readQueue(userId)) {
    // المعرّف بس: صف الطابور بيحمل معرّفه، والتعديل بيحمل معرّف الفاتورة اللي بيعدّلها.
    const ids = [row.localId, (row as { invoiceId?: string }).invoiceId].filter((x): x is string => Boolean(x));
    const onDevice = ids.some((id) => byId.has(id));
    if (!onDevice) {
      report.kept.push(row.localId);
      continue;
    }
    /**
     * **شيل الصف من غير ما يتسجل «محذوف»** (٢٥ ديسمبر ٢٠٢٦): `removeQueued` بيكتب المعرّف في
     * `oqueue-deleted-v1`، والقارئ بيعتبر أي معرّف هناك مستند متمسوح — فكانت الفاتورة المحفوظة
     * تختفي من القايمة أول ما تفتح شاشة التقارير (اللي بتحمّل القايمة كاملة فيصير `onDevice` صح).
     * الصف هنا بيتشال لأنه محفوظ على الجهاز، وده مش حذف.
     */
    dropLocalQueued(userId, [row.localId]);
    report.dropped.push(row.localId);
  }

  for (const w of readWrites(userId)) {
    if (w.op !== "stock_count") continue;
    /**
     * **الجرد ما يتشالش غير لو فشل فعلًا والصنف نفسه مش موجود** (٢١ ديسمبر ٢٠٢٦، مينا).
     *
     * قبل كده كل جرد كان بيتشال من الطابور هنا، فأصناف صفّرها بالجرد رجعت سالب أول فتحة بعد
     * التحديث: الكمية المتعدّدة كانت في الطابور بس، ولما اتشالت الشاشة رجعت تقرا الكمية القديمة.
     * الجرد المعلّق (لسه ما اتبعتش) أو المرفوض لسبب تاني **بيفضل** — هو الكمية الصح على الجهاز.
     */
    const reason = String(w.refused ?? w.lastError ?? "");
    const gone = /not found|no rows|مش موجود|غير موجود/i.test(reason);
    if (!gone) continue;
    dropWrite(userId, w.qid, "purged");
    report.stockCounts.push(w.qid);
  }
  return report;
}
