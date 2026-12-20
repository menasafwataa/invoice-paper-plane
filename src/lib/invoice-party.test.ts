import { describe, expect, it } from "vitest";
import { resolveSaveParty, syncPartyFromSource } from "@/lib/invoice-party";

describe("مزامنة العميل من الفاتورة الأصلية (المرتجع)", () => {
  const source = { party_id: "p1", party_name: "أحمد اختبار" };

  it("الحقلين فاضيين والفاتورة الأصلية وصلت ⇒ بياخد عميلها", () => {
    expect(syncPartyFromSource({ partyId: null, partyName: "", source })).toEqual({
      partyId: "p1",
      partyName: "أحمد اختبار",
    });
  });

  it("المستخدم غيّر العميل قبل ما الأصلية توصل ⇒ ما بيدهسش اختياره", () => {
    expect(syncPartyFromSource({ partyId: "p9", partyName: "عميل تاني", source })).toBeNull();
    expect(syncPartyFromSource({ partyId: "p9", partyName: "", source })).toBeNull();
    expect(syncPartyFromSource({ partyId: null, partyName: "عميل تاني", source })).toBeNull();
  });

  it("مفيش فاتورة أصلية ⇒ مفيش مزامنة", () => {
    expect(syncPartyFromSource({ partyId: null, partyName: "", source: null })).toBeNull();
  });
});

describe("مين بيتكتب في party_id عند الحفظ", () => {
  const parties = [{ id: "p1", name: "أحمد اختبار" }];

  it("اسم مكتوب بإيد ومش في القايمة ⇒ وقوف وطلب إضافة العميل", () => {
    expect(resolveSaveParty({ noParty: false, partyId: null, name: "أحمد", parties })).toEqual({ kind: "missing" });
  });

  it("اسم مطابق لطرف موجود ⇒ بيتحفظ بمعرّفه", () => {
    expect(resolveSaveParty({ noParty: false, partyId: null, name: "أحمد اختبار", parties })).toEqual({ kind: "ok", id: "p1" });
  });

  it("عميل مختار من القايمة ⇒ معرّفه زي ما هو", () => {
    expect(resolveSaveParty({ noParty: false, partyId: "p7", name: "أي حاجة", parties })).toEqual({ kind: "ok", id: "p7" });
  });

  it("بيع سريع بدون عميل ⇒ مفيش حساب، وده مقصود", () => {
    expect(resolveSaveParty({ noParty: true, partyId: null, name: "", parties })).toEqual({ kind: "ok", id: "" });
  });

  it("مفيش اسم خالص ⇒ رسالة «اكتب اسم العميل أولاً»", () => {
    expect(resolveSaveParty({ noParty: false, partyId: null, name: "  ", parties })).toEqual({ kind: "empty" });
  });
});
