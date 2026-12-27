import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { dropWrite, readWrites, writeQueuedRows, type QueuedWrite } from "./write-queue";

/**
 * **العملية المحلية بتتطبّق على قاعدة الجهاز وتتشال من الطابور** (٢٤ ديسمبر ٢٠٢٦، قرار المنسّق).
 *
 * في الوضع المحلي `writeOrQueueInner` بيكتب الصف بعلامة `local: true` (`write-queue.ts:797`)،
 * و`runWritePass` بيتخطّى كل صف متعلّم `local` (`write-queue.ts:1045`) — فالطابور مكانه للأبد،
 * والأصناف والعملاء والطلبيات وعروض الأسعار عايشين فيه بدل قاعدة الجهاز. ده خلى البرنامج عنده
 * **مصدرين للبيانات**: السجلات المعتمدة، والطابور. وكل عيوب «التحويل بيفتح فاضي» و«الطلبية لسه
 * مفتوحة» و«`customer_id: null`» طالعة منه.
 *
 * المرحلة ١ هنا: `product` · `party` · `order` · `quotation`. الباقي (فلوس ومخزون) لسه على مساره.
 *
 * **الذرّية:** لكل عملية: تتطبّق على المرآة، وبعد ما الكتابة تنجح **بس** تتشال من الطابور. لو
 * الكتابة فشلت، العملية تفضل مكانها ومفيش حاجة تضيع. والتطبيق **idempotent**: الصف بيتطابق
 * بالمعرّف، فتطبيق نفس العملية مرتين ما بيعملش صفين.
 */
const PHASE_ONE = new Set(["product", "party", "order", "quotation"]);

/**
 * **الترحيل ورا فلاج، مقفول افتراضيًا** (٢٤ ديسمبر ٢٠٢٤، قرار المنسّق): مقارنة الأرقام المالية لسه
 * ما اتعملتش، وبيانات مينا سنتين شغل. الفلاج بيتفتح في بناء الويب بس (اللي المراجع بيقيس عليه)،
 * و**بيقفل في بناء الـAPK** — فبيانات تليفونه ما تتلمسش قبل ما المقارنة تخلص.
 *
 * التفعيل: `VITE_QUEUE_MIGRATE=1` وقت البناء. الـAPK (`__APK_SPA__`) بيقفلها مهما كانت القيمة.
 */
export function queueMigrationEnabled(): boolean {
  try {
    if (typeof __APK_SPA__ !== "undefined" && __APK_SPA__) return false;
  } catch {
    /* مش بناء APK */
  }
  return String(import.meta.env?.VITE_QUEUE_MIGRATE ?? "") === "1";
}

/**
 * **الترحيل قابل للتراجع** (٢٤ ديسمبر ٢٠٢٦): كل عملية بتتطبّق بتتنسخ هنا قبل ما تتشال من الطابور،
 * فلو الأرقام طلعت بفرق قرش واحد بنرجّع الطابور زي ما كان بأمر واحد. النسخة دي على الجهاز، وبتتمسح
 * لما الترحيل يثبت (أمر منفصل).
 */
export const MIGRATED_LOG_KEY = "queue-migrated-v1";

const logKey = (userId: string) => `${MIGRATED_LOG_KEY}:${userId}`;

function readLog(userId: string): QueuedWrite[] {
  if (typeof localStorage === "undefined" || !userId) return [];
  try {
    const raw = localStorage.getItem(logKey(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as QueuedWrite[]) : [];
  } catch {
    return [];
  }
}

function writeLog(userId: string, rows: QueuedWrite[]): void {
  if (typeof localStorage === "undefined" || !userId) return;
  localStorage.setItem(logKey(userId), JSON.stringify(rows));
}

/** العمليات اللي اترحلت واتشالت من الطابور — للمراجعة أو للتراجع. */
export function migratedWrites(userId: string): QueuedWrite[] {
  return readLog(userId);
}

/**
 * **تراجع**: بترجّع الطابور زي ما كان قبل الترحيل. صفوف المرآة بتفضل (نفس البيانات، والـidempotent
 * بيمنع التكرار)، فالتراجع ما بيمسحش حاجة — بيرجّع الطابور بس.
 */
export function rollbackLocalQueueMigration(userId: string): number {
  const log = readLog(userId);
  if (!userId || log.length === 0) return 0;
  const current = readWrites(userId);
  const have = new Set(current.map((w) => w.qid));
  const missing = log.filter((w) => !have.has(w.qid));
  if (missing.length === 0) return 0;
  writeQueuedRows(userId, [...current, ...missing]);
  writeLog(userId, []);
  return missing.length;
}

/** المرآة اللي كل نوع بيتكتب فيها. */
const MIRROR: Record<string, string[]> = {
  product: ["products"],
  party: ["customers", "suppliers"],
  order: ["orders"],
  quotation: ["quotations"],
};

export interface MigrateResult {
  /** العمليات اللي اتطبقت واتشالت من الطابور. */
  applied: number;
  /** العمليات اللي لسه في الطابور (نوع مش في المرحلة دي، أو الكتابة فشلت). */
  kept: number;
  /** الأخطاء بالاسم، مش مخفية. */
  failed: Array<{ op: string; id: string; reason: string }>;
}

const rowIdOf = (w: QueuedWrite): string => {
  const args = (w as { args?: Record<string, unknown> }).args ?? {};
  const payload = (args["payload"] ?? {}) as { id?: string | null };
  return String(payload.id ?? args["id"] ?? w.clientId ?? "");
};

const rowOf = (w: QueuedWrite): Record<string, unknown> => {
  const args = (w as { args?: Record<string, unknown> }).args ?? {};
  const payload = (args["payload"] ?? {}) as Record<string, unknown>;
  const id = rowIdOf(w);
  return { ...payload, id, created_at: payload["created_at"] ?? new Date(w.createdAt).toISOString() };
};

async function upsert(userId: string, key: string, row: Record<string, unknown>): Promise<void> {
  const current = await readOfflineEntry<unknown>(key, userId).catch(() => undefined);
  const rows = Array.isArray(current) ? (current as Array<Record<string, unknown>>) : [];
  const id = String(row["id"] ?? "");
  const at = rows.findIndex((r) => String(r?.["id"] ?? "") === id);
  const next = at >= 0 ? rows.map((r, i) => (i === at ? { ...r, ...row } : r)) : [row, ...rows];
  await writeOfflineEntry(userId, key, { data: next, savedAt: Date.now() } as never);
}

/**
 * بتطبّق عمليات المرحلة ١ على مرايا الجهاز وتشيلها من الطابور. بترجّع الأعداد — الشاشة والسجل
 * بيقروا الأرقام دي، مش «تمام».
 */
export async function migrateLocalQueueToDevice(userId: string): Promise<MigrateResult> {
  const out: MigrateResult = { applied: 0, kept: 0, failed: [] };
  if (!userId) return out;
  const rows = readWrites(userId);
  for (const w of rows) {
    if (!PHASE_ONE.has(w.op)) {
      out.kept += 1;
      continue;
    }
    if (!("local" in w) || !(w as { local?: boolean }).local) {
      // مش كتابة محلية: مسارها السيرفر زي ما هو.
      out.kept += 1;
      continue;
    }
    const row = rowOf(w);
    const id = String(row["id"] ?? "");
    if (!id) {
      out.kept += 1;
      out.failed.push({ op: w.op, id: "", reason: "no id" });
      continue;
    }
    const keys = MIRROR[w.op] ?? [];
    try {
      for (const key of keys) {
        // العميل والمورد في نفس القايمتين: الصف بيتكتب في اللي نوعه بيقول عليه، والتاني بيتخطّى
        // لو الصف مش فيه أصلًا (ما بنضيفش عميل في قايمة الموردين).
        if (w.op === "party") {
          const kind = String((w as { args?: { payload?: { kind?: string } } }).args?.payload?.kind ?? "");
          const wanted = kind === "supplier" ? "suppliers" : "customers";
          if (key !== wanted) continue;
        }
        await upsert(userId, key, row);
      }
    } catch (e) {
      out.kept += 1;
      out.failed.push({ op: w.op, id, reason: e instanceof Error ? e.message : "write failed" });
      continue;
    }
    // **بعد نجاح الكتابة بس**: العملية تتشال. لو الشيل فشل، الصف بيفضل في المرآة والطابور — والـ
    // idempotent بيمنع التكرار في المحاولة اللي بعدها.
    if (dropWrite(userId, w.qid, "migrated")) {
      writeLog(userId, [...readLog(userId), w]);
      out.applied += 1;
    }
    else {
      out.kept += 1;
      out.failed.push({ op: w.op, id, reason: "queue drop failed" });
    }
  }
  return out;
}
