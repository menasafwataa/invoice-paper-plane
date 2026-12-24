import { describe, expect, it } from "vitest";
import { noteDeviceOpen, readDeviceOpen, shortDeviceId } from "./device-open";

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

describe("سجل فتح الجهاز", () => {
  it("أول فتح بيتكتب مرة، والعدد بيزيد، وآخر فتح بيتحرك", () => {
    const ls = memoryStore();
    const a = noteDeviceOpen(new Date("2026-12-24T08:00:00Z"), ls, "dev-1", "1.9.224");
    expect(a?.opens).toBe(1);
    expect(a?.firstOpenAt).toBe("2026-12-24T08:00:00.000Z");
    const b = noteDeviceOpen(new Date("2026-12-24T09:30:00Z"), ls, "dev-1", "1.9.224");
    expect(b?.opens).toBe(2);
    expect(b?.firstOpenAt).toBe("2026-12-24T08:00:00.000Z");
    expect(b?.lastOpenAt).toBe("2026-12-24T09:30:00.000Z");
    expect(readDeviceOpen(ls)?.opens).toBe(2);
  });

  it("النسخة بتتحدّث لو البرنامج اتحدّث، ومفيش اسم ولا تليفون في السطر", () => {
    const ls = memoryStore();
    noteDeviceOpen(new Date("2026-12-24T08:00:00Z"), ls, "dev-1", "1.9.224");
    const after = noteDeviceOpen(new Date("2026-12-25T08:00:00Z"), ls, "dev-1", "1.9.225");
    expect(after?.version).toBe("1.9.225");
    const raw = ls.getItem("device-open-v1") ?? "";
    expect(raw).not.toMatch(/name|phone/);
  });

  it("مفيش معرّف جهاز = مفيش سطر، والفتح بيكمّل", () => {
    const ls = memoryStore();
    expect(noteDeviceOpen(new Date(), ls, "", "1.9.224")).toBeNull();
    expect(readDeviceOpen(ls)).toBeNull();
  });

  it("معرّف قصير للعرض", () => {
    expect(shortDeviceId("a1b2c3d4-e5f6")).toBe("a1b2c3d4");
    expect(shortDeviceId("")).toBe("—");
  });
});
