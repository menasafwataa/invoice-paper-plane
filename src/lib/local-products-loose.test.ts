// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { rememberLocalProductQtysLoose, PRODUCTS_ENTRY } from "./local-products";
import { readSavedListLoose, writeOfflineEntry } from "./offline-cache";

const UID = "u-loose";

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("sb-loose-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
  await writeOfflineEntry(UID, PRODUCTS_ENTRY as never, {
    data: [
      { id: "p1", name: "كبدة", qty: -27 },
      { id: "p2", name: "بامية", qty: 4 },
    ],
    savedAt: 1,
    queryKey: ["products"],
  } as never);
});

describe("كتابة الجرد على الجهاز: صنف واحد ما يوقفش الباقي", () => {
  it("الصنف الموجود بيتكتب، والناقص والسالـب بيتقالوا بالاسم", async () => {
    const out = await rememberLocalProductQtysLoose(UID, new Map([["p1", 0], ["p3", 0], ["p2", -5]]));
    expect(out.saved).toEqual(["p1"]);
    expect(out.missing).toEqual(["p3"]);
    expect(out.rejected).toEqual(["بامية"]);
    const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS_ENTRY as never);
    expect(saved?.find((p) => p.id === "p1")?.qty).toBe(0);
    expect(saved?.find((p) => p.id === "p2")?.qty).toBe(4);
  });

  it("كلهم موجودين ⇒ كلهم بيتكتبوا", async () => {
    const out = await rememberLocalProductQtysLoose(UID, new Map([["p1", 0], ["p2", 9]]));
    expect(out.saved.sort()).toEqual(["p1", "p2"]);
    expect(out.missing).toEqual([]);
    expect(out.rejected).toEqual([]);
  });
});
