import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readWrites } from "./write-queue";

/**
 * الطابور لازم يتقرا **وقت الرسم**، مش من حالة بتتحدّث على الحدث بعديه.
 *
 * العيب (٢٠ ديسمبر ٢٠٢٦): `usePendingWrites` كانت بتحدّث حالتها على `oqueue-change` بس، والحفظ بيرسم
 * الشاشة قبل الحدث ⇒ الرسمة اللي بعد «حفظ» بتقرا مصفوفة فاضية ⇒ «اتحفظ» والرقم ما اتحركش. الرصيد
 * الافتتاحي ١٠٠ كان بياخد ٦ محاولات عشان يبان.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("الطابور في نفس الرسمة", () => {
  it("الهوك بيقرا التخزين وقت الرسم", () => {
    const src = read("src/lib/pending.ts");
    expect(src).toMatch(/useSyncExternalStore\(/);
    expect(src).toMatch(/readWrites\(uid\)/);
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
});
