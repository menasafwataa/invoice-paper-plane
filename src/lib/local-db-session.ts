import { createLocalDbClient, type LocalDbClient } from "./local-db-client";
import { markLocalDbBlocked } from "./local-db-flags";
import { readDeviceSnapshot } from "./local-db-migrate";
import type { SnapshotForDb } from "./local-db";
import type { Invoice } from "./types";
import { isNativeApp } from "./native-bridge";
import { adoptNativeEngine } from "./local-db-native";

const NATIVE_REFUSED_KEY = "native-db-refused:v1";

function nativeRefused(): boolean {
  try {
    return localStorage.getItem(NATIVE_REFUSED_KEY) === "1";
  } catch {
    return true;
  }
}

function noteNativeRefused(): void {
  try {
    localStorage.setItem(NATIVE_REFUSED_KEY, "1");
  } catch {
    return;
  }
}

/**
 * **قاعدة الجهاز للجلسة الواحدة** (٢٠ ديسمبر ٢٠٢٦): كل شاشة هتقرا من القاعدة بتشترك في نفس البناء —
 * بناء واحد للجلسة، مش بناء لكل شاشة.
 *
 * البناء بياخد ~٨٢٤ مللي على بيانات مينا، فمش بيتعمل في مسار أول رسم: الشاشة بتسأل، بتاخد `null`
 * وبتكمل بالطريقة القديمة (الذاكرة)، ولما البناء يخلص الشاشة بتبدّل للقاعدة في الرسم اللي بعده.
 * يعني التحويل التدريجي ما بيوقّفش شاشة، والشاشة اللي لسه على الذاكرة شغالة زي ما هي.
 */
export interface LocalDbSession {
  /** البناء الحالي (أو اللي خلص) — نفس الـpromise لأي شاشة تطلب في نفس الوقت. */
  client(): Promise<LocalDbClient | null>;
  /** العميل لو البناء خلص فعلًا، من غير انتظار. */
  current(): LocalDbClient | null;
}

let session: { userId: string; promise: Promise<LocalDbClient | null>; client: LocalDbClient | null } | null = null;

export function getLocalDbSession(userId: string, opts: { snapshot?: SnapshotForDb } = {}): LocalDbSession {
  if (!userId) return { client: async () => null, current: () => null };
  if (!session || session.userId !== userId) {
    const started: { userId: string; promise: Promise<LocalDbClient | null>; client: LocalDbClient | null } = {
      userId,
      client: null,
      promise: Promise.resolve(null),
    };
    started.promise = (async () => {
      try {
        // النسخة بتتقرا مرة واحدة، والبناء بيحصل من نفس النسخة اللي الشاشات شايفاها.
        const snapshot = opts.snapshot ?? (await readDeviceSnapshot());
        const client = createLocalDbClient();
        await client.init(snapshot);
        started.client = client;
        if (isNativeApp() && !nativeRefused()) {
          const native = await adoptNativeEngine({
            reference: client,
            snapshot,
            onRefused: () => noteNativeRefused(),
          });
          if (native) started.client = native;
        }
        return started.client;
      } catch {
        await markLocalDbBlocked(userId, { reason: "error" }).catch(() => undefined);
        return null;
      }
    })();
    session = started;
  }
  const mine = session;
  return { client: () => mine.promise, current: () => mine.client };
}

/** أول صفحة فواتير من القاعدة، أو null لو البناء لسه ما خلصش. */
export async function firstPageFromDb(userId: string, limit = 50): Promise<Invoice[] | null> {
  const client = getLocalDbSession(userId).current();
  if (!client) return null;
  return client.request<Invoice[]>({ kind: "page", offset: 0, limit });
}

export function resetLocalDbSessionForTests(): void {
  session = null;
}
