import { describe, expect, it, vi } from "vitest";
import { chooseDriver, nativeIsBlocked, resetDriverChoiceForTests, type DbDriver } from "./db-driver";

const fake = (kind: "sqljs" | "native"): DbDriver => ({
  kind,
  init: async () => undefined,
  request: async <T,>() => undefined as T,
  close: async () => undefined,
});

describe("اختيار محرك القاعدة", () => {
  it("مش على أندرويد: sql.js", async () => {
    resetDriverChoiceForTests();
    const d = await chooseDriver(() => false, async () => fake("sqljs"), null);
    expect(d.kind).toBe("sqljs");
  });

  it("على أندرويد والـplugin مش موجود: البرنامج بيفتح على sql.js", async () => {
    resetDriverChoiceForTests();
    const d = await chooseDriver(() => true, async () => fake("sqljs"), null);
    expect(d.kind).toBe("sqljs");
    expect(nativeIsBlocked()).toBe(true);
  });

  it("بعد ما الأصل يفشل مرة، ما بيحاولش تاني في كل فتحة", async () => {
    resetDriverChoiceForTests();
    await chooseDriver(() => true, async () => fake("sqljs"), null);
    const again = await chooseDriver(() => true, async () => fake("sqljs"), null);
    expect(again.kind).toBe("sqljs");
    expect(nativeIsBlocked()).toBe(true);
  });

  it("لو isNative نفسها رمت، بنكمل على sql.js", async () => {
    resetDriverChoiceForTests();
    const d = await chooseDriver(
      () => {
        throw new Error("no bridge");
      },
      async () => fake("sqljs"),
      null,
    );
    expect(d.kind).toBe("sqljs");
  });

  it("لو فتح القاعدة الأصلية فشل، بنرجع لـsql.js ونسجل", async () => {
    resetDriverChoiceForTests();
    vi.doMock("@capacitor-community/sqlite", () => ({
      createNativeDriver: async () => {
        throw new Error("native open failed");
      },
    }));
    const d = await chooseDriver(() => true, async () => fake("sqljs"), null);
    expect(d.kind).toBe("sqljs");
    expect(nativeIsBlocked()).toBe(true);
    vi.doUnmock("@capacitor-community/sqlite");
  });
});
