import type { LocalDbClient } from "./local-db-client";
import type { DbRequest, SnapshotForDb } from "./local-db";
import type { DbDriver } from "./db-driver";
import { VERIFY_REQUESTS } from "./db-migration";

/**
 * **المحرك الأصلي ما بياخدش مكان القديم غير لما يرد نفس أرقامه** (٢١ ديسمبر ٢٠٢٦).
 *
 * القاعدة على الجهاز مش ملف محفوظ: هي بتتبني من نسخة الجهاز (`readDeviceSnapshot`) كل جلسة. فمفيش
 * ملف قديم ينقل، اللي في الحقيقة «الترحيل» = بناء تاني من **نفس النسخة** على المحرك الأصلي، وبعدين
 * مقارنة كل رقم مع العميل اللي البرنامج شغال بيه دلوقتي. أي فرق ⇒ بنرجع للقديم فورًا، والعلم بيتكتب
 * عشان ما نعيدش المحاولة كل فتحة.
 */
export type NativeLoader = (snapshot: SnapshotForDb | null) => Promise<DbDriver>;

export interface AdoptOptions {
  reference: LocalDbClient;
  snapshot: SnapshotForDb | null;
  load?: NativeLoader;
  /** بينادي مرة واحدة بس لما المحرك الأصلي يرفض — عشان ما نكررش المحاولة كل جلسة. */
  onRefused?: (reason: "load" | "differ" | "error", detail?: string) => void;
}

function clientOver(driver: DbDriver): LocalDbClient {
  return {
    mode: "inline",
    async init() {
      return;
    },
    async request<T = unknown>(req: DbRequest) {
      return (await driver.request<T>(req)) as T;
    },
  };
}

export async function adoptNativeEngine(opts: AdoptOptions): Promise<LocalDbClient | null> {
  let driver: DbDriver;
  try {
    driver = await (opts.load ?? (await import("./native-driver")).createNativeDriver)(opts.snapshot);
  } catch (e) {
    opts.onRefused?.("load", String((e as Error)?.message ?? e));
    return null;
  }

  try {
    for (const req of VERIFY_REQUESTS) {
      const expected = await opts.reference.request(req);
      const got = await driver.request(req);
      if (JSON.stringify(got) !== JSON.stringify(expected)) {
        await driver.close().catch(() => undefined);
        opts.onRefused?.("differ", req.kind);
        return null;
      }
    }
  } catch (e) {
    await driver.close().catch(() => undefined);
    opts.onRefused?.("error", String((e as Error)?.message ?? e));
    return null;
  }

  return clientOver(driver);
}
