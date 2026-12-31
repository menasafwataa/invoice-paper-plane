import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import { flushOfflineCache, readOfflineEntry } from "./offline-cache";
import { rememberLocalPayment } from "./local-payments";
import type { Payment } from "./types";

/**
 * السبب الجذري اللي خلّى السند يختفي رغم إنه اتكتب محليًا.
 *
 * `writeSnapshotNow` في offline-cache بتكتب رد السيرفر فوق نسخة الجهاز كل ما كويري يستقر. ورد
 * السيرفر مش فيه السند اللي لسه ما اترفعش، فالكتابة دي كانت بتمسحه بعد ٦٠٠ مللي من الحفظ — وبعد
 * إعادة الفتح السند مش موجود (بلاغ مينا، ١٨ ديسمبر، على 1.6.91).
 */
const voucher = (id: string): Payment =>
  ({
    id,
    party_type: "supplier",
    party_id: "s1",
    party_name: "عميل تجريبي ١",
    amount: 500,
    direction: "out",
    notes: null,
    method: "نقدي",
    reference: null,
    branch_id: null,
    created_at: "2026-12-18T00:00:00Z",
  }) as unknown as Payment;

const serverRows = (): Payment[] => [
  { id: "old-1", party_type: "supplier", party_id: "s9", party_name: "قديم", amount: 100, direction: "out", notes: null, method: "نقدي", reference: null, branch_id: null, created_at: "2026-12-01T00:00:00Z" } as unknown as Payment,
];

const copyIds = async () =>
  ((await readOfflineEntry<Payment[]>("payments", "u1")) ?? []).map((r) => r.id).sort();

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: "c-1", branch_id: null }));
  localStorage.setItem("ocache-v2:last-user", "u1");
});

describe("نسخة السيرفر ما بتمسحش سند لسه ما اترفعش", () => {
  it("بعد ما كويري السندات يستقر برد السيرفر، السند المحلي لسه موجود", async () => {
    await rememberLocalPayment("u1", voucher("local-1"));
    const qc = new QueryClient();
    // رد السيرفر: سند قديم واحد، مفيهوش السند الجديد
    qc.setQueryData(["payments"], serverRows());
    await flushOfflineCache(qc, "u1");
    expect(await copyIds()).toEqual(["local-1", "old-1"]);
  });

  /**
   * **قرار ٢٦ ديسمبر ٢٠٢٦ بيغلب شرط ١٨ ديسمبر**: «أي صف على الجهاز مش موجود في القايمة يفضل —
   * إلا لو جه طلب حذف صريح» (`offline-cache.ts:3239-3242`: `unionRowsById(previous?.data, merged)`
   * بعد `keepUnsynced`). فالسند المرفوع بيفضل على الجهاز، والحارس الحقيقي هو **مفيش نسخة تانية**.
   * فلتر `sent` القديم (`unsyncedPaymentIds`/`keepUnsynced`) اتشال في ٣١ ديسمبر ٢٠٢٦ لأنه كان
   * بيتحسب وبعدين الاتحاد بيرجّع كل حاجة — كود ميت بيبان كأنه حارس.
   */
  it("السند اللي اترفع (sent) بيفضل على الجهاز، ومرة واحدة بس", async () => {
    await rememberLocalPayment("u1", voucher("local-2"));
    // المزامنة نجحت: الحالة بقت sent
    const raw = JSON.parse(localStorage.getItem("payments-sync-v1:u1") ?? "{}");
    raw["local-2"] = { sync: "sent", at: Date.now() };
    localStorage.setItem("payments-sync-v1:u1", JSON.stringify(raw));

    const qc = new QueryClient();
    qc.setQueryData(["payments"], serverRows());
    await flushOfflineCache(qc, "u1");
    // ٢٦ ديسمبر: اتحاد بالـid — الصف اللي على الجهاز ما بيتشالش بقايمة ناقصة، والنسخة واحدة.
    const ids = await copyIds();
    expect(ids).toEqual(["local-2", "old-1"]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
