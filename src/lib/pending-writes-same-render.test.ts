import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readWrites } from "./write-queue";

/**
 * الطابور لازم يتقرا **وقت الرسم**، مش من حالة بتتحدّث على الحدث بعديه.
 *
 * العيب (٢٠ ديسمبر ٢٠٢٦): `usePendingWrites` كانت بتحدّث حالتها على `oqueue-change` بس، والحفظ بيرسم
 * الشاشة قبل الحدث ⇒ الرسمة اللي بعد «حفظ» بتقرا مصفوفة فاضية ⇒ «اتحفظ» والرقم ما اتحركش. ونفس
 * السبب في حالتين تانيين: الحفظ أثناء دورة مزامنة شغالة (الدورة بتأجّل الحدث لآخرها)، والحفظ قبل ما
 * المستمع يتركّب.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("الطابور في نفس الرسمة", () => {
  it("الهوك بيقرا التخزين وقت الرسم", () => {
    const src = read("src/lib/pending.ts");
    expect(src).toMatch(/useSyncExternalStore\(/);
    expect(src).toMatch(/readWrites\(uid\)/);
    // الـid من الجهاز من أول رسمة: أول رسمة على الطابور الصح مش على مصفوفة فاضية.
    expect(src).toMatch(/useState<string \| null>\(\(\) => storedUserId\(\)\)/);
  });

  it("الكتابة بتظهر في القراءة اللي بعدها فورًا، والمرجع ثابت لو ما اتغيرش", () => {
    const uid = "u-same-render";
    const row = (id: string, qid: string) => ({
      op: "party",
      args: { kind: "customers", id, payload: { name: id, opening_balance: 100 } },
      qid,
      clientId: `c-${qid}`,
      createdAt: 1,
      attempts: 0,
    });
    localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify([row("c1", "W-1")]));
    const first = readWrites(uid);
    expect(first).toHaveLength(1);
    // نفس النص ⇒ نفس المصفوفة بالمرجع: `useSyncExternalStore` ما بيعيدش الرسم بلا سبب.
    expect(readWrites(uid)).toBe(first);
    // كتابة جديدة ⇒ قراءة جديدة فيها الصف الجديد، ومرجع مختلف.
    localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify([...first, row("c2", "W-2")]));
    const second = readWrites(uid);
    expect(second).toHaveLength(2);
    expect(second).not.toBe(first);
  });

  it("كتابة أثناء دورة مزامنة: الحدث مؤجل، والصف موجود في القراءة اللي بعدها", () => {
    const uid = "u-quiet-pass";
    const row = (id: string) => ({
      op: "product",
      args: { id, payload: { name: id, sale_price: 10 } },
      qid: `W-${id}`,
      clientId: `c-${id}`,
      createdAt: 1,
      attempts: 0,
    });
    localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify([]));
    // الدورة الشغالة ما بتبعتش `oqueue-change`؛ الشاشة بتعيد الرسم لسبب تاني (قفل الديلوج مثلًا).
    const before = readWrites(uid);
    localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify([row("p1")]));
    const after = readWrites(uid);
    expect(before).toHaveLength(0);
    // القراءة وقت الرسم شافت الصف بلا ما حدث يوصل.
    expect(after.map((w) => w.clientId)).toEqual(["c-p1"]);
  });

  it("طابور اتشال بالكامل: القراءة ترجع فاضية بمرجع ثابت", () => {
    const uid = "u-cleared";
    localStorage.setItem(`owrites-v1:${uid}`, JSON.stringify([{ op: "party", args: { kind: "customers", id: "x", payload: {} }, qid: "W-x", clientId: "c-x", createdAt: 1, attempts: 0 }]));
    expect(readWrites(uid)).toHaveLength(1);
    localStorage.removeItem(`owrites-v1:${uid}`);
    const empty = readWrites(uid);
    expect(empty).toHaveLength(0);
    expect(readWrites(uid)).toBe(empty);
  });
});
