import { buildLocalDb, handleDbRequest, type DbRequest, type DbResponse, type SnapshotForDb } from "./local-db";
import type { Database } from "sql.js";

/**
 * **القاعدة في worker** (٢٠ ديسمبر ٢٠٢٦، قاعدة مينا: القاعدة في worker والـUI ما يستناش أي استعلام).
 *
 * الرسائل: { id, req } ← والرد { id, res }. التهيئة بتبني القاعدة من نسخة الجهاز مرة واحدة، وبعدها
 * كل قراءة بترجع في رسالة لوحدها.
 */
let db: Database | null = null;

type Init = { id: number; init: SnapshotForDb | null };
type Msg = Init | { id: number; req: DbRequest };

const reply = (id: number, res: DbResponse) => {
  (self as unknown as { postMessage: (m: unknown) => void }).postMessage({ id, res });
};

self.onmessage = async (event: MessageEvent<Msg>) => {
  const msg = event.data;
  try {
    if ("init" in msg) {
      db = await buildLocalDb(msg.init ?? {});
      reply(msg.id, { ok: true, value: true });
      return;
    }
    if (!db) {
      reply(msg.id, { ok: false, error: "db not ready" });
      return;
    }
    reply(msg.id, handleDbRequest(db, msg.req));
  } catch (e) {
    reply(msg.id, { ok: false, error: (e as Error)?.message ?? "worker failed" });
  }
};
