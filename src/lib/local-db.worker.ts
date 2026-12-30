import { DeferredSaver, SCHEMA, buildLocalDb, handleDbRequest, newLocalDb, type DbRequest, type DbResponse, type SnapshotForDb } from "./local-db";
import { readDbFile, schemaStamp, writeDbFile } from "./local-db-file";
import type { Database } from "sql.js";

/**
 * **القاعدة في worker** (٢٠ ديسمبر ٢٠٢٦، قاعدة مينا: القاعدة في worker والـUI ما يستناش أي استعلام).
 *
 * الرسائل: { id, req } ← والرد { id, res }. التهيئة بتبني القاعدة من نسخة الجهاز مرة واحدة، وبعدها
 * كل قراءة بترجع في رسالة لوحدها.
 *
 * **والقاعدة بتتفتح من ملف على القرص** (٣٠ ديسمبر ٢٠٢٦): التهيئة بتحاول تقرا بايتات SQLite محفوظة
 * (`local-db-file.ts`) قبل ما تبني من المرايا. لو الملف موجود وبصمة مخططه مطابقة، البناء اللي بياخد
 * ثواني وذاكرة مش بيحصل أصلًا. وكل كتابة بتوسّم `DeferredSaver` (المكتوب من ٢٠ ديسمبر ومكانش مستعمل)
 * فيحفظ الملف بعد ثانية سكون.
 *
 * أي فشل في الملف = رجوع كامل للطريق القديم: بناء من المرايا. الملف مكسب سرعة، مش شرط للعمل.
 */
let db: Database | null = null;
let saver: DeferredSaver | null = null;
const STAMP = schemaStamp(SCHEMA);

type Init = { id: number; init: SnapshotForDb | null; userId?: string };
type Msg = Init | { id: number; req: DbRequest };

const reply = (id: number, res: DbResponse) => {
  (self as unknown as { postMessage: (m: unknown) => void }).postMessage({ id, res });
};

/** الطلبات اللي بتغيّر القاعدة: بعدها الملف محتاج حفظ. */
const isWrite = (kind: string) =>
  kind.startsWith("upsert") || kind.startsWith("delete") || kind === "rebuild" || kind === "reset";

self.onmessage = async (event: MessageEvent<Msg>) => {
  const msg = event.data;
  try {
    if ("init" in msg) {
      const userId = msg.userId ?? "";
      let fromFile: Database | null = null;
      if (userId) {
        const bytes = await readDbFile(userId, STAMP).catch(() => null);
        if (bytes) {
          try {
            fromFile = await newLocalDb(bytes);
          } catch {
            fromFile = null; // ملف تالف: بناء من المرايا
          }
        }
      }
      db = fromFile ?? (await buildLocalDb(msg.init ?? {}));
      if (userId) {
        saver = new DeferredSaver(
          () => db,
          (bytes) => writeDbFile(userId, STAMP, bytes).then(() => undefined),
        );
        // أول مرة: الملف بيتكتب بعد البناء، فالفتحة الجاية تفتح في لحظة.
        if (!fromFile) saver.markDirty();
      }
      reply(msg.id, { ok: true, value: true });
      return;
    }
    if (!db) {
      reply(msg.id, { ok: false, error: "db not ready" });
      return;
    }
    const res = handleDbRequest(db, msg.req);
    if (res.ok && isWrite(msg.req.kind)) saver?.markDirty();
    reply(msg.id, res);
  } catch (e) {
    reply(msg.id, { ok: false, error: (e as Error)?.message ?? "worker failed" });
  }
};
