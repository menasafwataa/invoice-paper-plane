import { listLocalBackups, readBackupFile } from "./backup";
import { currentUid, readAll } from "./read-all";
import { fileProductRows, planProductsRestore, writeProductsRestore } from "./products-restore";

/**
 * **الأصناف بترجع لوحدها لو ضاعت** (٢٩ ديسمبر ٢٠٢٦، ٤٤١).
 *
 * المقاس على جهاز مينا: ٦ أصناف على الجهاز و٣٩١ في نسخته الاحتياطية — يعني ٣٨٥ صنف ضاعوا، والراجل
 * واقف مش قادر يفوتر. الزرار اليدوي ما اشتغلش، فالقرار: **البرنامج يصلّح نفسه** أول ما يفتح.
 *
 * القواعد:
 * - **الأصناف بس**. لا فواتير ولا بنود ولا أرصدة ولا عملاء — ولا رقم واحد بيتغيّر.
 * - **ضمّ بالمعرّف**: الموجود على الجهاز بيكسب، والناقص بس بيتضاف، ومفيش صف بيتشال.
 * - **نسخة أمان** من اللي على الجهاز قبل أي كتابة، في `localStorage` بمفتاح مستقل — لو حصل أي غلط،
 *   الحالة القديمة موجودة بايت ببايت.
 * - **أوفلاين**: بتقرا من نسخة الجهاز نفسها (`almandoub-backups` في IndexedDB)، مفيش أي طلب شبكة.
 * - **مش بتشتغل إلا لو النقص كبير**: نص الأصناف أو أكتر ضايع. فرق صنفين أو تلاتة مش مدعاة كتابة.
 * - **بتقول الحقيقة**: «رجّعت الأصناف: من ٦ لـ٣٩١» أو سبب ما اشتغلتش (مفيش نسخة، النسخة نفسها ناقصة،
 *   فشلت الكتابة) — مفيش صمت.
 */
export type AutoRestoreOutcome = {
  /** نفّذت كتابة؟ */
  restored: boolean;
  before: number;
  after: number;
  /** السطر اللي بيتقال للمستخدم — null يعني مفيش حاجة تستاهل تتقال. */
  line: string | null;
};

const SAFETY_PREFIX = "products-safety-v1:";
const LINE_KEY = "products-restore-line-v1";
/** أقل من نص اللي في النسخة = نقص كبير يستاهل استرجاع تلقائي. */
const LOST_RATIO = 0.5;

let ranThisSession = false;

/** بيسجّل الحالة الحالية في `localStorage` قبل أي كتابة. بيرجّع المفتاح أو null لو فشل. */
function saveSafetyCopy(rows: unknown[]): string | null {
  try {
    const key = `${SAFETY_PREFIX}${new Date().toISOString()}`;
    localStorage.setItem(key, JSON.stringify(rows));
    // بنحتفظ بآخر ٣ نسخ أمان بس — مش هنملّي مساحة الجهاز.
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(SAFETY_PREFIX)).sort();
    for (const old of keys.slice(0, Math.max(0, keys.length - 3))) localStorage.removeItem(old);
    return key;
  } catch {
    return null;
  }
}

/**
 * آخر سطر استرجاع — شاشة النسخ الاحتياطي هي اللي بتقراه وتعرضه.
 *
 * **«مفيش نسخة احتياطية» المحفوظة بتتمسح** (٢٩ ديسمبر ٢٠٢٦): النسخة اللي على أجهزة المستخدمين من
 * ٤٤٧ فيها السطر ده محفوظ، وكان بيطلع على كل شاشة. القراءة بتمسحه وترجّع `null` بدل ما تعرضه.
 */
export function lastRestoreLine(): string | null {
  try {
    const line = localStorage.getItem(LINE_KEY);
    if (line && line.includes("مفيش نسخة احتياطية")) {
      localStorage.removeItem(LINE_KEY);
      return null;
    }
    return line;
  } catch {
    return null;
  }
}

export function noteRestoreLine(line: string): void {
  try {
    localStorage.setItem(LINE_KEY, line);
  } catch {
    /* التخزين ممتلئ: السطر بيتقال على الشاشة برضه */
  }
}

/**
 * المحاولة الواحدة في الجلسة. `force` بيتخطى حارس «مرة واحدة» (للتستات وللزرار اليدوي).
 */
export async function autoRestoreProducts(force = false): Promise<AutoRestoreOutcome> {
  if (ranThisSession && !force) return { restored: false, before: 0, after: 0, line: null };
  ranThisSession = true;
  const device = (await readAll("products").catch(() => [])) as unknown[];
  const before = device.length;
  const quiet: AutoRestoreOutcome = { restored: false, before, after: before, line: null };
  try {
    const backups = await listLocalBackups();
    if (backups.length === 0) {
      /**
       * **«مفيش نسخة احتياطية» مش رسالة خطأ** (٢٩ ديسمبر ٢٠٢٦، بوابة النسخ: الشريط ظهر على كل شاشة
       * — أول فتح والرئيسية والفواتير والتقارير — لأي مستخدم جديد ما عملش نسخة بعد). مفيش ضياع
       * أصناف في الحالة دي، وشاشة النسخ الاحتياطي هي اللي بتقول إن مفيش نسخة. الاسترجاع بيسكت،
       * والرسالة اللي بتتبعت للشاشة بتتفلتر على شاشة النسخ بس.
       */
      return quiet;
    }
    /**
     * **أكبر نسخة، مش أحدث نسخة** (٢٩ ديسمبر ٢٠٢٦): الجهاز بيعمل نسخة كل يوم — لو العيب حصل قبل
     * نسختين، أحدث نسخة بتبقى ناقصة زي الجهاز، والاسترجاع منها بيضيف صفر ويفضل ساكت. فبنقرا آخر ٣
     * نسخ ونختار اللي فيها أصناف أكتر.
     */
    let fileRows: ReturnType<typeof fileProductRows> = [];
    for (const copy of backups.slice(0, 3)) {
      const rows = fileProductRows(await readBackupFile(await readFile(copy.id)));
      if (rows.length > fileRows.length) fileRows = rows;
    }
    if (fileRows.length === 0) {
      return { ...quiet, line: "النسخة الاحتياطية اللي على الجهاز مفيهاش أصناف — محتاج نسخة كاملة" };
    }
    const plan = planProductsRestore(fileRows, device);
    // مفيش نقص كبير؟ مفيش كتابة. (ومفيش سطر: الشاشة بتقول العدد بنفسها.)
    if (plan.add === 0 || before >= fileRows.length * LOST_RATIO) return quiet;
    const uid = await currentUid();
    if (!uid) return { ...quiet, line: "مفيش مستخدم على الجهاز — مش قادر أرجّع الأصناف" };
    const safety = saveSafetyCopy(device);
    if (!safety) return { ...quiet, line: "مساحة الجهاز مش كفاية لنسخة أمان — مفيش حاجة اتكتبت" };
    const res = await writeProductsRestore(uid, fileRows, device);
    if (!res.ok) {
      return { ...quiet, line: `فشل استرجاع الأصناف: ${res.error} — الحالة القديمة محفوظة في نسخة الأمان` };
    }
    // **التحقق بعد الكتابة**: العدد اللي بيتقرا تاني، مش اللي حسبناه.
    const after = ((await readAll("products").catch(() => [])) as unknown[]).length;
    if (after <= before) {
      return { ...quiet, after, line: `الكتابة تمت لكن العدد لسه ${after} — محتاج مراجعة` };
    }
    return { restored: true, before, after, line: `رجّعت الأصناف: من ${before} لـ${after}` };
  } catch (e) {
    return { ...quiet, line: `مش قادر أرجّع الأصناف: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** الملف نفسه من مخزن النسخ على الجهاز. */
async function readFile(id: string): Promise<File> {
  const { readLocalBackup } = await import("./backup");
  return readLocalBackup(id);
}
