// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **حارس: مستند معلّق ما يتشالش من الطابور عشان رقمه بيتكرر** (٢٣ ديسمبر ٢٠٢٦).
 *
 * `purgeLegacyQueue` كان بيشيل صف الطابور لو لقى **رقم** مطابق في قايمة الفواتير المحفوظة، مش
 * معرّف مطابق. والأرقام بتتكرر فعلًا (مينا كتب 10759 في البحث وطلع «0 فاتورة»)، فمستند لسه معلّق
 * كان ممكن يتشال لأن فيه فاتورة **تانية** بنفس الرقم محفوظة على الجهاز — يعني شغل يختفي من غير ما
 * يتبعت. القاعدة: المعرّف بس.
 */
const saved: Array<Record<string, unknown>> = [];

vi.mock("./offline-cache", async (orig) => {
  const actual = await orig<typeof import("./offline-cache")>();
  return { ...actual, readSavedListLoose: async () => saved };
});

const { setLocalOnly } = await import("./local-only");
const { purgeLegacyQueue } = await import("./queue-purge");
const { enqueueInvoice, readQueue } = await import("./offline-queue");

const UID = "u-dup";

const park = (number: string, key: string) =>
  enqueueInvoice(
    UID,
    { number, invoice_type: "sale", party_id: "party-1", party_name: "عميل" } as never,
    [{ name: "صنف", qty: 1, price: 100 } as never],
    1,
    key,
  );

beforeEach(() => {
  localStorage.clear();
  saved.length = 0;
  setLocalOnly(true);
});

describe("التنضيف ما يمسحش مستند معلّق برقم متكرر", () => {
  it("فاتورة محفوظة بنفس الرقم ومعرّف مختلف: الصف المعلّق يفضل في الطابور", async () => {
    saved.push({ id: "inv-saved-1", number: "10759", invoice_type: "sale", party_id: "party-1" });
    park("10759", "L-pending");
    const report = await purgeLegacyQueue(UID);
    expect(report.dropped).toEqual([]);
    expect(report.kept).toContain("L-pending");
    expect(readQueue(UID).map((q) => q.localId)).toContain("L-pending");
  });

  it("نفس المستند اتحفظ فعلًا بنفس المعرّف: الصف يتشال", async () => {
    saved.push({ id: "L-saved", number: "10759", invoice_type: "sale", party_id: "party-1" });
    park("10759", "L-saved");
    const report = await purgeLegacyQueue(UID);
    expect(report.dropped).toContain("L-saved");
    expect(readQueue(UID).map((q) => q.localId)).not.toContain("L-saved");
  });
});
