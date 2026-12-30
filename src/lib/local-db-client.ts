import { SCHEMA, buildLocalDb, handleDbRequest, newLocalDb, type DbRequest, type SnapshotForDb } from "./local-db";
import { readDbFile, schemaStamp } from "./local-db-file";
import type { Database } from "sql.js";

/**
 * **عميل القاعدة من الشاشات** (٢٠ ديسمبر ٢٠٢٦): الشاشة بتطلب صفحة أو رقم، والطلب بيمشي في worker.
 *
 * - في المتصفح: worker حقيقي (القاعدة والاستعلامات بره الـUI thread).
 * - في التست أو أي بيئة بلا Worker: نفس المنطق مباشرة على القاعدة، بنفس البروتوكول — فالحارس
 *   بيغطي المسارين.
 */
export interface LocalDbClient {
  /**
   * `userId` بيتبعت للـworker عشان يفتح ملف القاعدة المحفوظ (`local-db-file.ts`) — من غيره القاعدة
   * بتتبني من المرايا زي الأول (٣٠ ديسمبر ٢٠٢٦).
   */
  init(snapshot?: SnapshotForDb | null, opts?: { userId?: string }): Promise<void>;
  request<T = unknown>(req: DbRequest): Promise<T>;
  readonly mode: "worker" | "inline";
  /**
   * **إغلاق القاعدة وتحرير ذاكرتها** (٢٨ ديسمبر ٢٠٢٦، قياس الذاكرة: الرئيسية ٧٢٫٥ ميجا · الأصناف
   * ٥٩٫٨ · التقارير ٦٤٫٩ مقابل سقف ٥٠). قاعدة sql.js بتحمل **نسخة كاملة** من الفواتير والبنود في
   * ذاكرة WASM، وبتفضل طول الجلسة. الإغلاق بيرجّع الذاكرة، والفتح الجاي بيبنيها تاني من المخزن.
   */
  close?(): void;
}

export function createLocalDbClient(
  opts: { snapshot?: SnapshotForDb | null; forceInline?: boolean; initTimeoutMs?: number } = {},
): LocalDbClient {
  const canUseWorker = !opts.forceInline && typeof Worker !== "undefined";
  if (canUseWorker) {
    const worker = new Worker(new URL("./local-db.worker.ts", import.meta.url), { type: "module" });
    let seq = 0;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    worker.onmessage = (event: MessageEvent<{ id: number; res: { ok: boolean; value?: unknown; error?: string } }>) => {
      const entry = pending.get(event.data.id);
      if (!entry) return;
      pending.delete(event.data.id);
      if (event.data.res.ok) entry.resolve(event.data.res.value);
      else entry.reject(new Error(event.data.res.error ?? "query failed"));
    };
    const send = (payload: Record<string, unknown>) =>
      new Promise<unknown>((resolve, reject) => {
        seq += 1;
        pending.set(seq, { resolve, reject });
        worker.postMessage({ id: seq, ...payload });
      });
    const fail = (error: Error) => {
      for (const [, entry] of pending) entry.reject(error);
      pending.clear();
    };
    worker.onerror = () => fail(new Error("db worker failed"));
    worker.onmessageerror = () => fail(new Error("db worker message failed"));
    const deadline = opts.initTimeoutMs ?? 15_000;
    return {
      mode: "worker",
      close() {
        try {
          worker.terminate();
        } catch {
          /* العامل اتقفل خلاص */
        }
        fail(new Error("db closed"));
      },
      async init(snapshot, opts) {
        await Promise.race([
          send({ init: snapshot ?? null, userId: opts?.userId ?? "" }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("db worker timeout")), deadline)),
        ]);
      },
      async request<T>(req: DbRequest) {
        return (await send({ req })) as T;
      },
    };
  }

  let db: Database | null = null;
  return {
    mode: "inline",
    close() {
      try {
        db?.close();
      } catch {
        /* القاعدة اتقفلت خلاص */
      }
      db = null;
    },
    async init(snapshot, opts) {
      /**
       * **نفس ترتيب الـworker** (٣٠ ديسمبر ٢٠٢٦): ملف محفوظ أولًا، وبعده بناء من المرايا. المسار
       * المباشر بيتستعمل في التستات وفي متصفح بلا Worker، فالسلوك لازم يبقى واحد.
       */
      const userId = opts?.userId ?? "";
      let fromFile: Database | null = null;
      if (userId) {
        const bytes = await readDbFile(userId, schemaStamp(SCHEMA)).catch(() => null);
        if (bytes) {
          try {
            fromFile = await newLocalDb(bytes);
          } catch {
            fromFile = null;
          }
        }
      }
      db = fromFile ?? (await buildLocalDb(snapshot ?? {}));
    },
    async request<T>(req: DbRequest) {
      if (!db) throw new Error("db not ready");
      const res = handleDbRequest(db, req);
      if (!res.ok) throw new Error(res.error);
      return res.value as T;
    },
  };
}
