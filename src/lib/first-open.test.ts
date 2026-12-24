import { describe, expect, it } from "vitest";
import { cleanPhone, firstNameOk, firstOpenDone, firstPhoneOk, readFirstOpen, saveFirstOpen } from "./first-open";

function memoryStore(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

describe("أول فتح", () => {
  it("الاسم لازم حرفين على الأقل", () => {
    expect(firstNameOk("")).toBe(false);
    expect(firstNameOk(" م ")).toBe(false);
    expect(firstNameOk("محمد")).toBe(true);
  });

  it("الرقم المصري بأشكاله: ٠١، +٢٠، ومسافات", () => {
    expect(firstPhoneOk("01012345678")).toBe(true);
    expect(firstPhoneOk("011 2345 6789")).toBe(true);
    expect(firstPhoneOk("+20 101 234 5678")).toBe(true);
    expect(firstPhoneOk("00201012345678")).toBe(true);
    expect(firstPhoneOk("02012345678")).toBe(false);
    expect(firstPhoneOk("0101234567")).toBe(false);
    expect(firstPhoneOk("")).toBe(false);
  });

  it("الرقم بيتخزن أرقام لاتينية من غير مسافات", () => {
    expect(cleanPhone("+20 101 234 5678")).toBe("01012345678");
    expect(cleanPhone("0101-234-5678")).toBe("01012345678");
  });

  it("الحفظ على الجهاز، والقراءة بترجّع نفس الاسم والرقم", () => {
    const ls = memoryStore();
    expect(firstOpenDone("u1", ls)).toBe(false);
    expect(saveFirstOpen("u1", "محمد صابر", "01012345678", ls)).toBe(true);
    expect(firstOpenDone("u1", ls)).toBe(true);
    expect(readFirstOpen("u1", ls)?.phone).toBe("01012345678");
  });

  it("مدخلات ناقصة ما بتتحفظش، وما بتقفلش الشاشة", () => {
    const ls = memoryStore();
    expect(saveFirstOpen("u1", "", "01012345678", ls)).toBe(false);
    expect(saveFirstOpen("u1", "محمد", "123", ls)).toBe(false);
    expect(firstOpenDone("u1", ls)).toBe(false);
  });

  it("حساب تاني ليه هويته — مفيش وراثة", () => {
    const ls = memoryStore();
    saveFirstOpen("u1", "محمد", "01012345678", ls);
    expect(firstOpenDone("u2", ls)).toBe(false);
  });
});
