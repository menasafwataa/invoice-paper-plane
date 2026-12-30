// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./data", () => ({}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
vi.mock("./session", () => ({ currentUserId: async () => "u1" }));
vi.mock("./auth-session", () => ({ storedUserId: () => "u1" }));
vi.mock("./local-only", () => ({ isLocalOnly: () => true, mayPush: () => false }));

import { readSavedEntryNamed } from "./offline-cache";
import type { Payment } from "./types";
import { writeOrQueue } from "./write-queue";

/**
 * **نفس الـ`clientId` = مستند واحد** (٣٠ ديسمبر ٢٠٢٦).
 *
 * الحارس القديم كان بيعدّ صفوف **طابور الإرسال** (`readWrites`). في وضع «محلي بالكامل» مفيش طابور
 * أصلًا: الحفظ بيروح على مخزن الجهاز على طول ويرجّع "saved". فالحارس كان بيعدّ مسار مش موجود،
 * والصف مش بيتلاقى في الطابور فيقول «اتحفظ مرتين» والكود سليم.
 *
 * اللي لازم يفضل صح هو **تكرار المستند**: نفس `clientId` مرتين = سند واحد على الجهاز، والإجمالي
 * بيتحرك مرة واحدة؛ ونداءين بمعرّفين = سندين.
 */
const args = {
  party_type: "customer" as const,
  party_id: "p1",
  party_name: "عميل",
  amount: 100,
  notes: null,
  method: "نقدي",
  reference: null,
  group_id: null,
  invoice_id: null,
};

const savedPayments = async (): Promise<Payment[]> => {
  const back = await readSavedEntryNamed<Payment[]>("u1", "payments");
  return Array.isArray(back?.data) ? back!.data : [];
};

describe("نفس المعرّف ما بيعملش مستندين", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("نفس clientId مرتين = سند واحد على الجهاز", async () => {
    expect(await writeOrQueue({ op: "payment", clientId: "fixed-1", args })).toBe("saved");
    expect(await writeOrQueue({ op: "payment", clientId: "fixed-1", args })).toBe("saved");
    const rows = (await savedPayments()).filter((r) => r.id === "fixed-1");
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.amount)).toBe(100);
  });

  it("معرّفين مختلفين = سندين، والطرف بياخد الاتنين", async () => {
    await writeOrQueue({ op: "payment", clientId: "c-1", args });
    await writeOrQueue({ op: "payment", clientId: "c-2", args });
    const rows = (await savedPayments()).filter((r) => r.id === "c-1" || r.id === "c-2");
    expect(rows).toHaveLength(2);
  });
});
