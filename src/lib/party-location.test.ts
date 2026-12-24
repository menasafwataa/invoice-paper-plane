import { beforeEach, describe, expect, it } from "vitest";
import { clearPartyLocation, locationLabel, mapLinkFor, partyLocationOf, readPartyLocations, savePartyLocation } from "./party-location";

const UID = "u1";

beforeEach(() => {
  localStorage.clear();
});

describe("مكان العميل والمورد على الجهاز", () => {
  it("بيتحفظ وبيتقري بنفس الإحداثيات، ومحسوب على الحساب اللي كتبه", () => {
    savePartyLocation(UID, "c1", { lat: 30.0444, lng: 31.2357, label: "الشرابية" }, 1000);
    expect(partyLocationOf(UID, "c1")).toMatchObject({ lat: 30.0444, lng: 31.2357, label: "الشرابية", at: 1000 });
    expect(partyLocationOf("u2", "c1")).toBeNull();
  });

  it("بيرفض الإحداثيات الغلط بدل ما يكتب رقم في البحر", () => {
    expect(() => savePartyLocation(UID, "c1", { lat: Number.NaN, lng: 31 })).toThrow();
    expect(() => savePartyLocation(UID, "c1", { lat: 91, lng: 31 })).toThrow();
    expect(() => savePartyLocation(UID, "c1", { lat: 30, lng: 181 })).toThrow();
    expect(readPartyLocations(UID)).toEqual({});
  });

  it("المسح بيرجّع الطرف من غير مكان", () => {
    savePartyLocation(UID, "c1", { lat: 30, lng: 31 });
    clearPartyLocation(UID, "c1");
    expect(partyLocationOf(UID, "c1")).toBeNull();
  });

  it("لينك الخريطة والنص اللي في الكارت", () => {
    const loc = savePartyLocation(UID, "c1", { lat: 30.0444, lng: 31.2357 });
    expect(mapLinkFor(loc)).toBe("https://www.google.com/maps/search/?api=1&query=30.0444,31.2357");
    expect(locationLabel(loc)).toBe("مكان العميل");
    expect(locationLabel({ ...loc, label: "المعادي" })).toBe("المعادي");
    expect(locationLabel(null)).toBe("");
  });

  it("مفتاح واحد لكل جهاز، وبيانات تالفة ما بتكسرش الشاشة", () => {
    savePartyLocation(UID, "c1", { lat: 30, lng: 31 });
    localStorage.setItem(`party-locations-v1:${UID}`, "{ليس JSON");
    expect(readPartyLocations(UID)).toEqual({});
  });
});
