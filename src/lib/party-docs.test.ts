import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PartyHasDocumentsError, partyDocumentCount, partyHasDocuments, partyKeys, PARTY_HAS_DOCUMENTS } from "./party-docs";

/**
 * حارس حذف الطرف — عيب «منع حذف عميل أو مورد عليه فواتير» (٢٧ ديسمبر ٢٠٢٦).
 *
 * قبل الإصلاح كان الفحص `invoices.filter(i => i.party_id === p.id)` على كاش الاستعلامات:
 * - مستند مسجّل بمفتاح الطرف التاني (`clientId` وقت الإنشاء) ما كانش بيتشوف ⇒ الحذف بيعدّي.
 * - كاش فاضي (شاشة لسه ما نزّلتش الفواتير) = صفر ⇒ الحذف بيعدّي.
 * الاختبارات دي بتثبّت السلوك الصح للدالة اللي الشاشة ومسارات الحذف بتستخدمها.
 */
describe("حارس حذف الطرف", () => {
  it("بيمنع الحذف لما فيه فاتورة على نفس المعرّف", () => {
    const party = { id: "c1" };
    expect(partyHasDocuments(party, { invoices: [{ party_id: "c1" }] })).toBe(true);
  });

  it("بيمنع الحذف لما المستند مسجّل بمفتاح تاني للطرف (clientId/qid)", () => {
    // الصف شايل c1، والفاتورة اتكتبت بـclientId وقت الإنشاء — نفس اللي `readAll` بيوحّده.
    const party = { id: "c1", clientId: "local-abc", qid: "L-1" };
    expect(partyHasDocuments(party, { invoices: [{ party_id: "local-abc" }] })).toBe(true);
    expect(partyHasDocuments(party, { payments: [{ party_id: "L-1" }] })).toBe(true);
  });

  it("بيمنع الحذف بسبب سند أو شيك كمان، مش الفواتير بس", () => {
    const party = { id: "s9" };
    expect(partyHasDocuments(party, { payments: [{ party_id: "s9" }] })).toBe(true);
    expect(partyHasDocuments(party, { cheques: [{ customer_id: "s9" }] })).toBe(true);
  });

  it("بيسيب الحذف يمشي لطرف مفيهوش أي مستند", () => {
    const party = { id: "c2", clientId: "local-xyz" };
    expect(partyHasDocuments(party, { invoices: [{ party_id: "c1" }], payments: [], cheques: [] })).toBe(false);
  });

  it("بيميّز بين عميل ومورد بنفس الاسم: المقارنة بالمعرّف مش بالاسم", () => {
    expect(partyHasDocuments({ id: "sup-1" }, { invoices: [{ party_id: "cus-1" }] })).toBe(false);
  });

  it("بيمنع الحذف لما فيه أكتر من مستند (العدد بيترجّع كامل)", () => {
    const docs = {
      invoices: [{ party_id: "c1" }, { party_id: "c1" }, { party_id: "other" }],
      payments: [{ party_id: "c1" }],
      cheques: [],
    };
    expect(partyDocumentCount(partyKeys({ id: "c1" }), docs)).toBe(3);
  });

  it("مفاتيح فاضية = مفيش حارس كاذب (مش بيمنع الحذف على الفاضي)", () => {
    expect(partyKeys({ id: null, clientId: "", qid: undefined })).toEqual([]);
    expect(partyHasDocuments({ id: null }, { invoices: [{ party_id: "" }] })).toBe(false);
  });
});

/**
 * **حزام الأمان في الطابور** (٢٧ ديسمبر ٢٠٢٦): شاشة الأطراف مش المسار الوحيد اللي بيحذف طرف —
 * `party_delete` بيدخل الطابور. الاختبار ده بيثبّت إن الحارس مركّب في المسارين بنفس الكود، وإن
 * الرفض بيوصل للواجهة بنفس الرسالة اللي trigger القاعدة بيرجّعها.
 */
describe("حزام الحذف في الطابور", () => {
  it("الطابور بيرفض party_delete لطرف عليه مستندات، بنفس كود القاعدة", () => {
    const queue = readFileSync("src/lib/write-queue.ts", "utf8");
    expect(queue).toContain('w.op === "party_delete"');
    expect(queue).toContain("partyHasDocuments");
    expect(queue).toContain("PartyHasDocumentsError");
    // والفحص على مستندات الجهاز: المحفوظ + اللي لسه في طابور الفواتير
    expect(queue).toContain("readSavedEntryNamed");
    expect(queue).toContain("readQueue");
  });

  it("الشاشة بتقرا مستندات الجهاز مش كاش الاستعلامات بس", () => {
    const screen = readFileSync("src/routes/_authenticated/parties.tsx", "utf8");
    expect(screen).toContain("deviceDocumentsOf");
    expect(screen).toContain('readAll("invoices")');
    expect(screen).toContain("PartyHasDocumentsError");
  });

  it("الخطأ شايل كود القاعدة نفسه فالرسالة واحدة", () => {
    const err = new PartyHasDocumentsError("c1");
    expect(err.message).toBe(PARTY_HAS_DOCUMENTS);
    expect(err.partyId).toBe("c1");
  });
});
